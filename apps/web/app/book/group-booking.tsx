"use client";

import {isGroupReceiptList} from "../../../../packages/schedule-client/group-receipt-list";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiBase, ApiFailure, bookingGroupsPath, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { GroupBookingPreview, GroupBookingReceipt, GroupBookingRequest, Session, Slot } from "../../lib/schedule-api";

import styles from "./group-booking.module.css";
import { GroupCancellation } from "./group-cancellation";
import { GroupRescheduleAction } from "./group-reschedule";

import {resolveBookingDeadline} from "./business-local-deadline";

const maxItems = 5;

type GroupEstimate = Pick<GroupBookingPreview, "estimated_finish" | "upper_finish" | "deadline" | "risk">;
type Selection = { slot: Slot; dependentId: string; attendee: string };

function byStart<T extends { slot: Slot }>(first: T, next: T) {
  return Date.parse(first.slot.starts_at) - Date.parse(next.slot.starts_at);
}

function FinishEstimate({ estimate, timezone }: { estimate: GroupEstimate; timezone: string }) {
  return <div>
    <p>Estimated group finish <strong>{formatTime(estimate.estimated_finish, timezone)}</strong></p>
    <p>With buffer {formatTime(estimate.upper_finish, timezone)}</p>
    {estimate.deadline && <p className={estimate.risk === "on_track" ? "sq-positive" : "sq-error"}>
      Finish by {formatTime(estimate.deadline, timezone)} · {estimate.risk.replaceAll("_", " ")}
    </p>}
  </div>;
}

function matchesGroupPreview(value:unknown,items:Selection[],deadline:string|null):value is GroupBookingPreview {
  if(!value||typeof value!=="object")return false;
  const preview=value as Partial<GroupBookingPreview>;
  if(!Array.isArray(preview.slots)||preview.slots.length!==items.length||
    typeof preview.estimated_finish!=="string"||typeof preview.upper_finish!=="string"||
    !Number.isFinite(Date.parse(preview.estimated_finish))||!Number.isFinite(Date.parse(preview.upper_finish))||
    Date.parse(preview.upper_finish)<Date.parse(preview.estimated_finish)||
    (deadline===null?preview.deadline!==null:typeof preview.deadline!=="string"||Date.parse(preview.deadline)!==Date.parse(deadline))||
    typeof preview.risk!=="string"||!receiptRisks.has(preview.risk))return false;
  const expected=new Map(items.map(({slot})=>[slot.id,slot]));
  for(const row of preview.slots){
    if(!row||typeof row!=="object")return false;
    const slot=expected.get(row.id);
    if(!slot||row.tenant_id!==slot.tenant_id||row.service_id!==slot.service_id||
      row.timezone!==slot.timezone||Date.parse(row.starts_at)!==Date.parse(slot.starts_at)||
      typeof row.service!=="string"||typeof row.professional!=="string"||
      (row.branch_name!=null&&typeof row.branch_name!=="string"))return false;
    expected.delete(row.id);
  }
  return expected.size===0;
}

export function GroupCheckout({ session, candidate, busy, setBusy, onExpired, onConfirmed }: {
  session: Session;
  candidate: Selection | null;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onExpired: () => void;
  onConfirmed: (receipt: GroupBookingReceipt) => void;
}) {
  const [items, setItems] = useState<Selection[]>([]);
  const [deadline, setDeadline] = useState("");
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [preview, setPreview] = useState<GroupBookingPreview | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const writing = useRef(false);
  const latest = items.reduce<Selection | undefined>((last,item) => !last || byStart(last,item) < 0 ? item : last, undefined);
  const timezone = latest?.slot.timezone;
  const deadlineMs = timezone && deadline ? resolveBookingDeadline(deadline,timezone) : null;
  const validDeadline = !deadline || deadlineMs !== null &&
    items.every(item => deadlineMs > Date.parse(item.slot.starts_at));
  const riskNeedsConsent = preview?.risk === "tight" || preview?.risk === "at_risk";
  const canAdd = candidate && items.length < maxItems && !items.some(item => item.slot.id === candidate.slot.id);

  function clearReview() {
    setPreview(null);
    setAcceptRisk(false);
    setError("");
    setRetry(false);
  }

  async function submit(confirm: boolean) {
    if (busy || writing.current || items.length < 2 || !validDeadline || confirm && (!preview || riskNeedsConsent && !acceptRisk)) return;
    const payload: GroupBookingRequest = {
      items: items.map(item => ({ slot_id: item.slot.id, dependent_id: item.dependentId || null })),
      deadline: deadlineMs !== null ? new Date(deadlineMs).toISOString() : null,
      accept_risk: confirm && acceptRisk,
    };
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      if (!confirm) {
        setPreview(null);
        setAcceptRisk(false);
        setRetry(false);
        const result = await request<unknown>(apiBase, bookingGroupsPath + "/preview", {
          method: "POST", sessionRef: session.session_id, body: payload,
        });
        if(!matchesGroupPreview(result,items,payload.deadline??null))throw new Error("Could not verify every group appointment. Review the group again.");
        setPreview(result);
        return;
      }
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() };
      const receipt = await request<unknown>(apiBase, bookingGroupsPath, {
        method: "POST", sessionRef: session.session_id, key: attempt.current.key, body: payload,
      });
      if (!isConfirmedGroup(receipt, items, payload.deadline ?? null)) {
        throw new Error("The full group booking could not be verified.");
      }
      onConfirmed(receipt);
    } catch (cause) {
      if (cause instanceof ApiFailure && cause.status === 401) {
        onExpired();
        return;
      }
      setError(cause instanceof Error ? cause.message : "Could not complete the group request.");
      if (confirm && (!(cause instanceof ApiFailure) || cause.status >= 500)) {
        setRetry(true);
      } else if (confirm) {
        setPreview(null);
        setRetry(false);
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return <section aria-label="Group appointment selection" className="sq-form">
    <h3>Group appointments</h3>
    <p>Select a time and attendee, then add the appointment. You can choose two to five times at this business.</p>
    <button className="sq-outline" type="button" disabled={busy || !canAdd || retry} onClick={() => {
      if (!candidate || !canAdd) return;
      setItems([...items, candidate]);
      clearReview();
    }}>Add selected appointment to group</button>
    {items.length > 0 && <ol className="sq-list">
      {[...items].sort(byStart).map((item, index) => {
        const slot = preview?.slots.find(slot => slot.id === item.slot.id) ?? item.slot;
        return <li key={slot.id}>
          <strong>{slot.service} · {item.attendee}</strong>
          <p>{formatTime(slot.starts_at, slot.timezone)} · {slot.professional}{slot.branch_name && ` · ${slot.branch_name}`}</p>
          <button type="button" className="sq-outline" disabled={busy || retry} aria-label={`Remove appointment ${index + 1}: ${slot.service}`} onClick={() => {
            setItems(items.filter(row => row.slot.id !== slot.id));
            clearReview();
          }}>Remove</button>
        </li>;
      })}
    </ol>}
    {timezone&&<label>Group finish-by deadline (optional, {timezone})
      <input type="datetime-local" disabled={busy || retry} value={deadline} onChange={event => {
        setDeadline(event.target.value);
        clearReview();
      }}/>
    </label>}
    {!validDeadline && <p className="sq-error" role="alert">Choose a valid local time after every selected appointment starts.</p>}
    {preview && timezone && <>
      <div role="status"><FinishEstimate estimate={preview} timezone={timezone}/></div>
      {riskNeedsConsent && <label className="sq-check">
        <input type="checkbox" disabled={busy || retry} checked={acceptRisk} onChange={event => setAcceptRisk(event.target.checked)}/>
        I accept that this group may finish after my deadline.
      </label>}
    </>}
    {error && <p className="sq-error" role="alert">{error}</p>}
    {retry && <p role="status">Confirmation was interrupted. Retry to check whether your group was booked.</p>}
    <button type="button" className="sq-primary" disabled={busy || items.length < 2 || !validDeadline || Boolean(riskNeedsConsent && !acceptRisk)} onClick={() => void submit(preview !== null)}>
      {busy ? "Checking group appointments…" : retry ? "Retry group confirmation" : preview ? "Confirm all appointments" : "Review group appointments"}
    </button>
  </section>;
}

const receiptStatuses=new Set(["confirmed","checked_in","serving","completed","cancelled","no_show","skipped"]);
const receiptRisks=new Set(["none","on_track","tight","at_risk"]);
const receiptId=(value:unknown):value is string=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(value);

function verifiedReceipts(value:unknown):value is GroupBookingReceipt[]{
  if(!isGroupReceiptList(value))return false;
  const groups=new Set<string>(),members=new Set<string>();
  return value.every(group=>{
    if(!receiptId(group.id)||groups.has(group.id)||!receiptRisks.has(group.risk))return false;
    groups.add(group.id);
    const business=group.items[0].slot.tenant_id;
    if(!receiptId(business))return false;
    return group.items.every(item=>{
      if(!receiptId(item.id)||members.has(item.id)||!receiptStatuses.has(item.status)||
        item.slot.tenant_id!==business||(item.slot.service_id!==undefined&&!receiptId(item.slot.service_id)))return false;
      members.add(item.id);
      return true;
    });
  });
}

function isConfirmedGroup(value:unknown,selections:Selection[],deadline:string|null):value is GroupBookingReceipt{
  const rows=[value];
  if(!verifiedReceipts(rows))return false;
  const group=rows[0];
  if(group.items.length!==selections.length||group.items.length<2||
    (deadline===null?group.deadline!==null:group.deadline===null||Date.parse(group.deadline)!==Date.parse(deadline)))return false;
  const tenant=selections[0].slot.tenant_id;
  const expected=new Map(selections.map(choice=>[choice.slot.id,choice]));
  const tokens=new Set<number>();
  for(const item of group.items){
    const choice=expected.get(item.slot.id);
    if(!choice||choice.slot.tenant_id!==tenant||item.slot.tenant_id!==tenant||item.status!=="confirmed"||
      Date.parse(item.slot.starts_at)!==Date.parse(choice.slot.starts_at)||
      (item.dependent==null?null:item.dependent.id)!==(choice.dependentId||null)||
      tokens.has(item.token_number))return false;
    expected.delete(choice.slot.id);
    tokens.add(item.token_number);
  }
  return expected.size===0;
}

type ReceiptScope={sessionRef:string;revision:string;reload:number;recent:GroupBookingReceipt|null};
type ReceiptSnapshot=ReceiptScope&({phase:"ready";rows:GroupBookingReceipt[]}|{phase:"failed"});

export function PrivateGroupReceipts({ session, recent, revision, onExpired, onChanged }: {
  session: Session;
  recent: GroupBookingReceipt | null;
  revision: string;
  onExpired: () => void;
  onChanged: () => void;
}) {
  const [opened,setOpened]=useState<{recent:GroupBookingReceipt|null;visible:boolean}|null>(null);
  const [snapshot,setSnapshot]=useState<ReceiptSnapshot|null>(null);
  const [reload,setReload]=useState(0);
  const [expanded,setExpanded]=useState<ReadonlySet<string>>(()=>new Set());
  const control=useRef<HTMLButtonElement>(null);
  const region=useRef<HTMLElement>(null);
  const expired=useEffectEvent(onExpired);
  const visible=opened?.recent===recent?opened.visible:recent!==null;
  const sessionRef=session.session_id;
  const scoped=snapshot?.sessionRef===sessionRef?snapshot:null;
  const current=scoped?.revision===revision&&scoped.reload===reload&&scoped.recent===recent?scoped:null;
  const loading=visible&&!current;
  const failed=current?.phase==="failed";
  const displayed=visible&&current?.phase==="ready"?current.rows:null;
  const pendingConfirmation=loading&&!scoped&&reload===0&&recent!==null&&verifiedReceipts([recent])?recent:null;

  useEffect(()=>{
    if(!visible)return;
    const controller=new AbortController();
    const {signal}=controller;
    const scope={sessionRef,revision,reload,recent};
    const timeout=setTimeout(()=>{
      if(signal.aborted)return;
      setSnapshot({...scope,phase:"failed"});
      controller.abort();
    },12000);
    void request<unknown>(apiBase,bookingGroupsPath,{sessionRef,signal})
      .then(rows=>{
        if(signal.aborted)return;
        if(!verifiedReceipts(rows))throw new Error("Invalid group receipt response.");
        setSnapshot({...scope,phase:"ready",rows});
      }).catch(cause=>{
        if(signal.aborted)return;
        setSnapshot({...scope,phase:"failed"});
        if(cause instanceof ApiFailure&&cause.status===401)expired();
      }).finally(()=>clearTimeout(timeout));
    return()=>{controller.abort();clearTimeout(timeout);};
  },[visible,sessionRef,revision,reload,recent]);

  function changed(){
    if(region.current?.contains(document.activeElement))control.current?.focus({preventScroll:true});
    setReload(value=>value+1);
    onChanged();
  }

  return <section ref={region} aria-label="Private group receipts" className="sq-panel sq-form">
    <h3>Group bookings</h3>
    <button ref={control} type="button" className="sq-outline" style={{minHeight:44}}
      aria-disabled={loading} onClick={()=>{
        if(loading)return;
        if(failed){setReload(value=>value+1);return;}
        const next=!visible;
        setOpened({recent,visible:next});
        if(next)setReload(value=>value+1);
      }}>{!visible?"View group bookings":failed?"Retry group bookings":loading?"Checking group bookings":"Hide group bookings"}</button>
    {loading&&<p role="status">Loading group bookings…</p>}
    {failed&&<p role="alert" className="sq-error">Could not load group bookings.</p>}
    {displayed?.length===0&&<p>No group appointments booked yet.</p>}
    {pendingConfirmation&&<p>Group booking confirmed: {pendingConfirmation.items.length} appointments · {tokenLabel(pendingConfirmation.items[0].token_number)}. Checking your receipt.</p>}
    {displayed?.map(group=>{
        const first=group.items[0];
        return <details key={group.id} className={`wf-config-card ${styles.receipt}`} open={expanded.has(group.id)} onToggle={event=>{
          const open=event.currentTarget.open;
          setExpanded(previous=>{
            if(previous.has(group.id)===open)return previous;
            const next=new Set(previous);
            if(open)next.add(group.id);else next.delete(group.id);
            return next;
          });
        }}>
          <summary style={{overflowWrap:"anywhere"}}>{first.slot.business} · {group.items.length} appointments · {tokenLabel(first.token_number)}</summary>
          <FinishEstimate estimate={group} timezone={first.slot.timezone}/>
          <ul className="sq-list">{[...group.items].sort(byStart).map(item=><li key={item.id}>
            <strong>{item.slot.service} · {item.dependent?.name ?? "Myself"}</strong>
            <p>{formatTime(item.slot.starts_at, item.slot.timezone)}{item.slot.branch_name && ` · ${item.slot.branch_name}`}</p>
            <p>{tokenLabel(item.token_number)} · {item.status.replaceAll("_", " ")}</p>
          </li>)}</ul>
          {group.items.every(item=>item.status==="cancelled")&&<p role="status">All appointments in this group were cancelled.</p>}
          <GroupCancellation key={group.items.map(item=>item.id+":"+item.version).join("|")} group={group}
            sessionRef={sessionRef} onExpired={onExpired} onCheckReceipt={changed}/>
          <GroupRescheduleAction key={"move:"+group.items.map(item=>item.id+":"+item.version).join("|")} group={group}
            sessionRef={sessionRef} onExpired={onExpired} onMoved={changed} onCheckReceipt={changed}/>
          <p>To change or cancel just one time, use that appointment in My bookings.</p>
        </details>;
    })}
  </section>;
}
