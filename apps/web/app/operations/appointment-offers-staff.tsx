"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, calendarDays, formatTime, localDate, request } from "../../lib/schedule-api";
import { WaitlistOfferHistory } from "./waitlist-offer-history";
import styles from "./appointment-offers-staff.module.css";
import type { Session, Slot, Tenant } from "../../lib/schedule-api";

type Props = {tenant: Tenant; session: Session; onExpired: () => void};
const offerStatuses = ["offered", "accepted", "declined", "revoked", "expired"] as const;
type OfferStatus = typeof offerStatuses[number];
const statusIntervalMs = 10_000;
const slotLoadTimeoutMs = 10_000;
const maxAutomaticChecks = 96;

type Offer = {
  id: string; slot_id: string; service_id: string; business: string; service: string;
  branch_name?: string | null;
  starts_at: string; timezone: string; expires_at: string; status: OfferStatus; version: number;
};
type ActiveReceipts = {items: (Offer & {auto_reoffer: boolean})[]; capped: boolean};
type Slots = {day: string; options: Slot[]; capped: boolean};
type Preview = {status: "eligible"|"empty"|"unavailable"; expired_offers: number; other_closed_offers: number; history_capped: boolean};
type Attempt = {slot: Slot; key: string; autoReoffer: boolean};
const staffRoles = new Set(["owner", "manager", "receptionist"]);
const reofferRoles = new Set(["owner", "manager"]);

function readPreview(value: unknown): Preview | null {
  if (!value || typeof value !== "object") return null;
  const {status, expired_offers, other_closed_offers, history_capped}=value as Record<string, unknown>;
  if ((status!=="eligible"&&status!=="empty"&&status!=="unavailable") ||
    typeof expired_offers!=="number" || !Number.isSafeInteger(expired_offers) || expired_offers<0 ||
    typeof other_closed_offers!=="number" || !Number.isSafeInteger(other_closed_offers) || other_closed_offers<0 ||
    typeof history_capped!=="boolean") return null;
  const total=expired_offers+other_closed_offers;
  // The advisory endpoint reports at most the latest 100 closed offers.
  if (total>100 || (history_capped&&total!==100)) return null;
  return {status, expired_offers, other_closed_offers, history_capped};
}

async function catalog(tenant: Tenant, day: string, signal: AbortSignal): Promise<Slots> {
  const params = new URLSearchParams({tenant_id: tenant.id, day, limit: "100"});
  const rows = await request<Slot[]>(apiBase, "/schedule/catalog?" + params, {signal});
  return {
    day, capped: rows.length === 100,
    options: rows.filter(slot => slot.tenant_id === tenant.id && slot.published && slot.available
      && slot.allocation === "appointment" && localDate(slot.starts_at, tenant.timezone) === day),
  };
}

function offerError(cause: ApiFailure): string {
  if (cause.code === "WAITLIST_NO_ELIGIBLE_ENTRY") {
    return "No eligible waitlist customer is waiting for this service and date.";
  }
  if (cause.code === "SLOT_UNAVAILABLE") {
    return "This slot is no longer available for an offer. Load the available slots again.";
  }
  if (cause.status === 403) return "Your role cannot create a waitlist offer for this business.";
  if (cause.status === 404 || cause.status === 409 || cause.status === 422) {
    return "Could not create an offer. The slot may have changed or no eligible customer may be waiting. Load the available slots again.";
  }
  return "The offer could not be created. Try again after loading the available slots.";
}

function OfferReceipt({offer, tenant, sessionRef, onExpired, onReview, optedIn, mayWithdraw, recovered}: {
  offer: Offer; tenant: string; sessionRef: string; onExpired: () => void; onReview?: () => void; optedIn: boolean; mayWithdraw: boolean; recovered: boolean;
}) {
  const [status, setStatus] = useState<OfferStatus | null>(recovered ? null : offer.status);
  const [replacement, setReplacement] = useState<OfferStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [autoPaused, setAutoPaused] = useState(false);
  const terminal = useRef(offer.status !== "offered");
  const automaticChecks = useRef(0);
  const replacementPhase = useRef(false);
  const refresh = useRef<() => void>(() => {});
  const pauseChecks = useRef<() => void>(() => {});
  const withdrawal = useRef<AbortController | null>(null);
  const [reviewWithdrawal, setReviewWithdrawal] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawalError, setWithdrawalError] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const statusRegion = useRef<HTMLDivElement>(null);
  const focusAfterReviewChange = useRef(false);
  useLayoutEffect(() => {
    if (!focusAfterReviewChange.current) return;
    focusAfterReviewChange.current = false;
    const target = reviewWithdrawal ? keep.current : opener.current;
    (target && !target.disabled ? target : statusRegion.current)?.focus();
  }, [reviewWithdrawal]);
  useEffect(() => () => {
    const pending = withdrawal.current;
    withdrawal.current = null;
    pending?.abort();
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    let pending: AbortController | undefined;

    function schedule(delay = statusIntervalMs) {
      window.clearTimeout(timer);
      if (terminal.current || withdrawal.current || document.visibilityState !== "visible") return;
      if (automaticChecks.current >= maxAutomaticChecks) {
        setAutoPaused(true);
        return;
      }
      timer = window.setTimeout(() => void check(true), delay);
    }

    async function check(automatic: boolean) {
      if (pending || withdrawal.current || document.visibilityState !== "visible" || (automatic && terminal.current)) return;
      window.clearTimeout(timer);
      if (automatic) automaticChecks.current++;
      const controller = new AbortController();
      pending = controller;
      setChecking(true);
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        const result = await request<{status: OfferStatus; replacement_status?: OfferStatus | null}>(apiBase,
          `/appointment-waitlist/staff/offers/${encodeURIComponent(offer.id)}/status`,
          {tenant, sessionRef, signal: controller.signal});
        if (pending !== controller || controller.signal.aborted) return;
        if (!offerStatuses.includes(result?.status)) throw new Error("Invalid offer status");
        const successor = result.replacement_status ?? null;
        if (successor !== null && !offerStatuses.includes(successor)) throw new Error("Invalid replacement status");
        const closedForReoffer = optedIn && (result.status === "declined" || result.status === "expired");
        if (closedForReoffer && !replacementPhase.current) {
          replacementPhase.current = true;
          automaticChecks.current = 0;
          setAutoPaused(false);
        }
        const until = Math.min(Date.parse(offer.starts_at), Date.parse(offer.expires_at) + 15 * 60_000);
        terminal.current = result.status !== "offered" && (!closedForReoffer ||
          (successor ? successor !== "offered" : !(Date.now() < until)));
        if (terminal.current) setAutoPaused(false);
        setStatus(result.status);
        setReplacement(closedForReoffer ? successor : null);
      } catch (cause) {
        if (pending !== controller) return;
        setStatus(null);
        setReplacement(null);
        if (cause instanceof ApiFailure && cause.status === 401) {
          terminal.current = true;
          onExpired();
        }
      } finally {
        window.clearTimeout(timeout);
        if (pending === controller) {
          pending = undefined;
          setChecking(false);
          if (automatic && !terminal.current && automaticChecks.current >= maxAutomaticChecks) {
            setStatus(null);
            setReplacement(null);
          }
          schedule();
        }
      }
    }

    function cancelCheck() {
      window.clearTimeout(timer);
      const controller = pending;
      pending = undefined;
      controller?.abort();
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        schedule(0);
      } else {
        cancelCheck();
        setChecking(false);
        if (!terminal.current) {setStatus(null);setReplacement(null);}
      }
    }

    refresh.current = () => void check(false);
    pauseChecks.current = () => {cancelCheck();setChecking(false);};
    schedule(0);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelCheck();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [offer.id, offer.expires_at, offer.starts_at, optedIn, tenant, sessionRef, onExpired]);
  const deadline = Date.parse(offer.expires_at);
  const [deadlinePassed, setDeadlinePassed] = useState(() => Number.isFinite(deadline) && Date.now() >= deadline);
  useEffect(() => {
    if (offer.status !== "offered" || !Number.isFinite(deadline)) return;
    let timer: number;
    function checkDeadline() {
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) setDeadlinePassed(true);
      else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    }
    timer = window.setTimeout(checkDeadline, 0);
    document.addEventListener("visibilitychange", checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkDeadline);
    };
  }, [deadline, offer.status]);

  async function withdraw() {
    if (!mayWithdraw || !reviewWithdrawal || withdrawal.current || status !== "offered"
      || !Number.isFinite(deadline) || Date.now() >= deadline) return;
    const controller = new AbortController();
    withdrawal.current = controller;
    pauseChecks.current();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    statusRegion.current?.focus();
    setWithdrawing(true);
    setWithdrawalError("");
    let reload = true;
    try {
      const result = await request<{status: OfferStatus}>(apiBase,
        `/appointment-waitlist/staff/offers/${encodeURIComponent(offer.id)}/withdraw`, {
          method: "PATCH", tenant, sessionRef, signal: controller.signal, body: {expected_version: offer.version},
        });
      if (withdrawal.current !== controller) return;
      if (result?.status !== "revoked") throw new Error("Unexpected withdrawal response");
      reload = false;
      terminal.current = true;
      setStatus("revoked");
      setReplacement(null);
      setAutoPaused(false);
    } catch (cause) {
      if (withdrawal.current !== controller) return;
      setStatus(null);
      if (cause instanceof ApiFailure && cause.status === 401) {
        reload = false;
        onExpired();
      } else {
        setWithdrawalError("Withdrawal was not confirmed. Check the current offer status before trying again.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (withdrawal.current === controller) {
        withdrawal.current = null;
        setWithdrawing(false);
        setReviewWithdrawal(false);
        if (reload) refresh.current();
      }
    }
  }

  const needsRefresh = deadlinePassed && status === null;
  const canWithdraw = mayWithdraw && Number.isFinite(deadline) && !deadlinePassed && status === "offered";
  return <div>
    <div ref={statusRegion} role="status" tabIndex={-1}>
      <p><strong>{needsRefresh ? "Hold deadline passed." : status
        ? `Offer status: ${status}.` : "Offer status unknown."}</strong>{" "}
        {offer.service} at {formatTime(offer.starts_at, offer.timezone)}. Hold deadline:{" "}
        {localDate(offer.expires_at, offer.timezone)} at {formatTime(offer.expires_at, offer.timezone)} ({offer.timezone}).
      </p>
      {replacement && <p><strong>{`Automatic replacement status: ${replacement}.`}</strong> The original receipt above is unchanged.</p>}
      {optedIn && !replacement && (status === "declined" || status === "expired") &&
        <p>No automatic replacement has been confirmed. It may not be enabled or no eligible customer may remain.</p>}
      {needsRefresh && <p>Current offer status is unconfirmed. The customer may already have accepted.</p>}
      {status === null && !needsRefresh && <p>Could not confirm the current offer status.</p>}
      {withdrawing && <p>Withdrawing offer…</p>}
      {autoPaused && <p>Automatic refresh ended. Use Refresh offer status to check again.</p>}
    </div>
    <button type="button" className="sq-outline" disabled={checking || withdrawing} onClick={() => refresh.current()}>
      {checking ? "Checking offer status" : "Refresh offer status"}
    </button>
    {canWithdraw && (reviewWithdrawal ? <div className="sq-form" role="group" aria-label="Review offer withdrawal">
      <p>This releases the temporary hold without booking or automatically offering it to anyone else. The customer stays on the waitlist.</p>
      <div className="sq-actions">
        <button ref={keep} type="button" className="sq-outline" disabled={withdrawing}
          onClick={() => {focusAfterReviewChange.current=true;setReviewWithdrawal(false);}}>Keep offer active</button>
        <button type="button" className="sq-outline" disabled={withdrawing || checking} onClick={() => void withdraw()}>
          {withdrawing ? "Withdrawing offer…" : "Confirm withdrawal"}
        </button>
      </div>
    </div> : <button ref={opener} type="button" className="sq-outline" disabled={checking || withdrawing}
      onClick={() => {setWithdrawalError("");focusAfterReviewChange.current=true;setReviewWithdrawal(true);}}>Withdraw temporary offer</button>)}
    {withdrawalError && <p role="alert" className="sq-error">{withdrawalError}</p>}
    {onReview && replacement !== "offered" && replacement !== "accepted" && (status === "expired" || status === "declined" || status === "revoked") &&
      <button type="button" className="sq-outline" disabled={checking} onClick={onReview}>Review same slot for next offer</button>}
  </div>;
}

function StaffOfferPanel({tenant, session, onExpired}: Props) {
  const heading=useId();
  const today=localDate(new Date().toISOString(), tenant.timezone);
  const lastDay=calendarDays(today, 31).at(-1) ?? today;
  const [day, setDay]=useState(today);
  const validDay=Boolean(day&&day>=today&&day<=lastDay);
  const [slots, setSlots]=useState<Slots|null>(null);
  const [slotId, setSlotId]=useState("");
  const [reviewSlot, setReviewSlot]=useState("");
  const [task, setTask]=useState<"load"|"preview"|"offer"|"receipts"|null>(null);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [offer, setOffer]=useState<Offer|null>(null);
  const [autoReoffer, setAutoReoffer]=useState(false);
  const [receiptOptIn, setReceiptOptIn]=useState(false);
  const [recovered, setRecovered]=useState(false);
  const [receipts, setReceipts]=useState<ActiveReceipts|null>(null);
  const [receiptError, setReceiptError]=useState("");
  const canReoffer=reofferRoles.has(tenant.role);
  const [uncertain, setUncertain]=useState(false);
  const [error, setError]=useState("");
  const [refreshError, setRefreshError]=useState(false);
  const loadSlotsButton=useRef<HTMLButtonElement>(null);
  const pending=useRef<AbortController|null>(null);
  const attempt=useRef<Attempt|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);

  function updateDay(value: string) {
    setSlots(null);
    setSlotId("");
    setPreview(null);
    setError("");
    setRefreshError(false);
    setOffer(null);
    setReviewSlot("");
    setAutoReoffer(false);
    setDay(value);
  }

  async function loadReceipts() {
    if (pending.current || attempt.current) return;
    const controller=new AbortController();
    pending.current=controller;
    setTask("receipts");
    setReceipts(null);
    setReceiptError("");
    let timedOut=false;
    const timer=window.setTimeout(()=>{timedOut=true;controller.abort();},8000);
    try {
      const result=await request<ActiveReceipts>(apiBase, "/appointment-waitlist/staff/offers", {
        tenant:tenant.id, sessionRef:session.session_id, signal:controller.signal,
      });
      if (!controller.signal.aborted) setReceipts(result);
    } catch (cause) {
      if (controller.signal.aborted&&!timedOut) return;
      if (cause instanceof ApiFailure && cause.status===401) {onExpired();return;}
      setReceiptError("Could not load active offers. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (pending.current===controller) pending.current=null;
      if (!controller.signal.aborted||timedOut) setTask(null);
    }
  }

  function openReceipt(row: ActiveReceipts["items"][number]) {
    if (pending.current || attempt.current) return;
    updateDay(localDate(row.starts_at, tenant.timezone));
    setReceipts(null);
    setOffer(row);
    setRecovered(true);
    setReceiptOptIn(row.auto_reoffer);
  }

  async function load(reviewId?: string) {
    if (!validDay || pending.current || attempt.current) return;
    const controller=new AbortController();
    const {signal}=controller;
    pending.current=controller;
    setTask("load");
    setAutoReoffer(false);
    setReviewSlot("");
    setError("");
    setRefreshError(false);
    setSlots(null);
    setSlotId("");
    setPreview(null);
    const timer=window.setTimeout(()=>{
      if (signal.aborted || pending.current!==controller) return;
      pending.current=null;
      controller.abort();
      setError("Loading appointment slots timed out. Your date is still selected. Select Load available slots to retry.");
      setTask(null);
    },slotLoadTimeoutMs);
    try {
      const result=await catalog(tenant, day, signal);
      if (signal.aborted || pending.current!==controller) return;
      setSlots(result);
      if (reviewId) {
        if (result.options.some(slot=>slot.id===reviewId)) {
          setReviewSlot(reviewId);
          setSlotId(reviewId);
        } else {
          setError("The previous slot is not in the current availability results. No new offer was sent.");
        }
      }
    } catch {
      if (!signal.aborted && pending.current===controller) setError("Could not load appointment slots. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (pending.current===controller) {
        pending.current=null;
        if (!signal.aborted) setTask(null);
      }
    }
  }

  async function checkPreview() {
    if (!slotId || pending.current || attempt.current) return;
    const controller=new AbortController();
    pending.current=controller;
    setTask("preview");
    setReviewSlot(slotId);
    setAutoReoffer(false);
    setPreview(null);
    setError("");
    try {
      const result=await request<unknown>(apiBase, "/appointment-waitlist/staff/offers/preview?"+new URLSearchParams({slot_id:slotId}), {
        tenant:tenant.id, sessionRef:session.session_id, signal:controller.signal,
      });
      if (controller.signal.aborted) return;
      const reviewed=readPreview(result);
      if (!reviewed) throw new Error("Invalid eligibility preview");
      setPreview(reviewed);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status===401) {onExpired(); return;}
      setError(cause instanceof ApiFailure && cause.status===403 ? "Your role cannot preview offers." : "Preview unavailable. Refresh slots or retry the preview.");
    } finally {
      if (pending.current===controller) pending.current=null;
      if (!controller.signal.aborted) setTask(null);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const slot=attempt.current?.slot ?? slots?.options.find(item=>item.id===slotId);
    if (!slot || (!attempt.current && (preview ? preview.status!=="eligible" : reviewSlot===slot.id))) return;
    const controller=new AbortController();
    const {signal}=controller;
    const current=attempt.current ?? {slot, key:crypto.randomUUID(), autoReoffer:canReoffer && autoReoffer && preview?.status==="eligible"};
    attempt.current=current;
    pending.current=controller;
    setError("");
    setRefreshError(false);
    setOffer(null);
    setTask("offer");
    try {
      let result: Offer;
      try {
        result=await request<Offer>(apiBase, "/appointment-waitlist/staff/offers", {
          method:"POST", key:current.key, sessionRef:session.session_id, tenant:tenant.id,
          body:{slot_id:current.slot.id, ...(current.autoReoffer ? {auto_reoffer:true} : {})}, signal,
        });
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof ApiFailure && cause.status===401) {onExpired(); return;}
        if (cause instanceof ApiFailure && [400,403,404,409,422].includes(cause.status)) {
          attempt.current=null;
          setUncertain(false);
          setAutoReoffer(false);
          setSlots(null);
          setSlotId("");
          setPreview(null);
          setError(offerError(cause));
        } else {
          setUncertain(true);
          setError("Could not confirm the offer. Retry the same request to check without creating a duplicate.");
        }
        return;
      }
      if (signal.aborted) return;
      attempt.current=null;
      setUncertain(false);
      setOffer(result);
      setRecovered(false);
      setReceiptOptIn(current.autoReoffer);
      setAutoReoffer(false);
      setSlotId("");
      setPreview(null);
      setSlots(null);
      try {
        const updated=await catalog(tenant, day, signal);
        if (!signal.aborted) setSlots(updated);
      } catch {
        if (!signal.aborted) setRefreshError(true);
      }
    } finally {
      if (pending.current===controller) pending.current=null;
      if (!signal.aborted) setTask(null);
    }
  }

  const currentSlot=slots?.options.find(slot=>slot.id===slotId);
  return <section className={`sq-panel ${styles.panel}`} aria-labelledby={heading}>
    <h2 id={heading}>Offer an appointment from the waitlist</h2>
    <p>The next eligible customer for this service and date gets a hold for up to 15 minutes. This does not book the appointment or send a notification.</p>
    <div className="sq-form">
      <button type="button" className="sq-outline" disabled={task!==null||uncertain} onClick={()=>void loadReceipts()}>
        {task==="receipts"?"Loading active offers":"Find active offers"}
      </button>
      <WaitlistOfferHistory key={tenant.id+":"+session.session_id} tenant={tenant} session={session} onExpired={onExpired}/>
      {receiptError&&<p role="alert" className="sq-error">{receiptError}</p>}
      {receipts&&<div className="sq-form">
        {receipts.items.length===0?<p>No active offers for this business.</p>:<>
          <p>Active holds, soonest deadline first. Choose one to check its current status.</p>
          {receipts.items.map(row=><button key={row.id} type="button" className="sq-outline" disabled={task!==null||uncertain}
            onClick={()=>openReceipt(row)}>
            {row.service} · {formatTime(row.starts_at,row.timezone)}{row.branch_name?` · ${row.branch_name}`:""} · Hold until {formatTime(row.expires_at,row.timezone)}
          </button>)}
        </>}
        {receipts.capped&&<p>Showing the first 50 active holds by expiry.</p>}
      </div>}
    </div>
    <form className="sq-form" onSubmit={event=>{event.preventDefault();void load();}}>
      <label>Offer appointment date ({tenant.timezone})
        <input required type="date" min={today} max={lastDay} value={day} disabled={task!==null||uncertain}
          onChange={event=>updateDay(event.target.value)} />
      </label>
      <button ref={loadSlotsButton} type="submit" className="sq-outline" disabled={!validDay||uncertain} aria-disabled={task!==null}>
        {task==="load"?"Loading available slots":"Load available slots"}
      </button>
    </form>
    {slots?.day===day&&slots.options.length===0&&<p role="status">No available appointment slots for this date.</p>}
    {slots?.capped&&<p>Showing up to the first 100 published slots for this date.</p>}
    {((slots?.day===day&&slots.options.length>0)||uncertain)&&<form className="sq-form" onSubmit={create}>
      <label>Appointment slot
        <select value={slotId} required disabled={task!==null||uncertain}
          onChange={event=>{setSlotId(event.target.value);setPreview(null);setAutoReoffer(false);setError("");}}>
          <option value="">Choose a slot</option>
          {slots?.options.map(slot=><option key={slot.id} value={slot.id}>
            {formatTime(slot.starts_at, tenant.timezone)} · {slot.service} · {slot.professional}{slot.branch_name && ` · ${slot.branch_name}`}
          </option>)}
        </select>
      </label>
      {!uncertain&&reviewSlot===slotId&&Boolean(reviewSlot)&&!preview&&<p>Preview eligibility before sending an offer. Reviewing does not reserve the slot.</p>}
      {!uncertain&&<button type="button" className="sq-outline" disabled={task!==null||!currentSlot} onClick={()=>void checkPreview()}>
        {task==="preview"?"Checking eligibility":"Preview next eligible offer"}
      </button>}
      {preview&&<div role="status">
        <p>{preview.status==="eligible"?"An eligible applicant is currently available.":preview.status==="empty"?"No eligible applicant remains for this slot.":"This slot is no longer available. Refresh this date to choose another time."}</p>
        <p>{preview.expired_offers} expired · {preview.other_closed_offers} other closed offers{preview.history_capped?" (latest 100 closed offers)":" for this slot"}.</p>
        <p>Preview only. Eligibility and availability are checked again when issuing; no hold or booking has been created.</p>
      </div>}
      {preview?.status==="unavailable"&&!uncertain&&<button type="button" className="sq-outline"
        disabled={!validDay||task!==null} onClick={()=>{
          loadSlotsButton.current?.focus();
          void load();
        }}>Refresh slots for this date</button>}
      {canReoffer&&preview?.status==="eligible"&&!uncertain&&<div>
        <label className="sq-check"><input type="checkbox" checked={autoReoffer} disabled={task!==null}
          aria-describedby={heading+"-reoffer-help"} onChange={event=>setAutoReoffer(event.target.checked)} /> Allow one automatic replacement offer</label>
        <p id={heading+"-reoffer-help"}>If the server&apos;s local reoffer worker is enabled, a decline or expiry may offer this slot to the next eligible customer. Authorization ends at the slot start or 15 minutes after the original hold deadline, whichever is earlier. No automatic booking, notification, or further replacement is authorized.</p>
      </div>}
      {uncertain&&<p>The retry preserves your original request and any one-replacement authorization.</p>}
      <button type="submit" className="sq-primary" disabled={task!==null||(!uncertain&&(!currentSlot||(preview ? preview.status!=="eligible" : reviewSlot===slotId)))}>
        {task==="offer"?"Checking offer":uncertain?"Retry same offer":"Create temporary offer"}
      </button>
    </form>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {offer&&receiptOptIn&&<p>One replacement offer authorized for this receipt, subject to server configuration and current eligibility.</p>}
    {offer&&<OfferReceipt key={offer.id+":"+offer.version+":"+recovered} offer={offer} tenant={tenant.id} sessionRef={session.session_id} onExpired={onExpired} optedIn={receiptOptIn} mayWithdraw={canReoffer} recovered={recovered}
      onReview={validDay&&task===null&&!uncertain?()=>void load(offer.slot_id):undefined}/>}
    {refreshError&&<p role="alert">The offer was confirmed. Could not refresh availability; load the available slots again.</p>}
  </section>;
}

export function AppointmentOffersStaff(props: Props) {
  if (!staffRoles.has(props.tenant.role)) return null;
  return <StaffOfferPanel key={props.tenant.id+":"+props.tenant.timezone+":"+props.tenant.role+":"+props.session.session_id} {...props}/>;
}
