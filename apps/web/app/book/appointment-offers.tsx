"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Session } from "../../lib/schedule-api";

type Status = "offered" | "accepted" | "declined" | "revoked" | "expired";
type Offer = {
  id: string; slot_id: string; service_id: string; business: string; service: string;
  branch_name?: string | null;
  starts_at: string; timezone: string; expires_at: string; status: Status; version: number;
};
type Props = {session: Session; onExpired: () => void; onAccepted: (booking: Booking) => void};
type Attempt = {offer: Offer; key: string};
const endpoint = "/appointment-waitlist/offers";
const POLL_MS = 20_000;
const OFFER_READ_TIMEOUT_MS = 8_000;
const statuses: Record<Status, string> = {
  offered: "Available to accept", accepted: "Accepted", declined: "Declined", revoked: "Withdrawn", expired: "Expired",
};
const unreadable = "Could not check appointment offers. Refresh offers to try again.";
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isDate = (value: unknown): boolean => typeof value === "string" && Number.isFinite(Date.parse(value));

function parseOffers(value: unknown): Offer[] {
  if (!isRecord(value) || !Array.isArray(value.items)) throw new Error(unreadable);
  const ids = new Set<string>();
  return value.items.map((row: unknown) => {
    if (!isRecord(row) || typeof row.id !== "string" || !row.id || ids.has(row.id) ||
        typeof row.slot_id !== "string" || typeof row.service_id !== "string" ||
        typeof row.business !== "string" || typeof row.service !== "string" ||
        (row.branch_name != null && typeof row.branch_name !== "string") ||
        !isDate(row.starts_at) || !isDate(row.expires_at) ||
        typeof row.status !== "string" || !Object.hasOwn(statuses, row.status) ||
        typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1 ||
        typeof row.timezone !== "string" || !row.timezone) throw new Error(unreadable);
    // Invalid timezones throw while rendering a time; reject them before committing the read.
    try { new Intl.DateTimeFormat("en-IN", {timeZone: row.timezone}); }
    catch { throw new Error(unreadable); }
    ids.add(row.id);
    return row as Offer;
  });
}

const signature = (offer: Offer) => offer.id + ":" + offer.version;
const declineSignature = (offer: Offer) => "decline:" + signature(offer);
const hasTime = (offer: Offer, now: number) => Date.parse(offer.expires_at) > now;

function Offers({session, onExpired, onAccepted}: Props) {
  const [items, setItems] = useState<Offer[] | null>(null);
  const [opened, setOpened] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState("");
  const keepOffer = useRef<HTMLButtonElement>(null);
  const backToOffer = useRef<HTMLButtonElement>(null);
  const refreshOffers = useRef<HTMLButtonElement>(null);
  const recoverOfferFocus = useCallback((includeBrowsing = false) => {
    const focused = document.activeElement;
    const isReview = focused?.matches("[data-waitlist-offer-review-control]");
    const isBrowsing = includeBrowsing && focused?.matches("[data-accept-review-trigger], [data-decline-trigger]");
    if (focused && (isReview || isBrowsing) && details.current?.contains(focused)) {
      refreshOffers.current?.focus();
    }
  }, []);
  const acceptTrigger = useRef<HTMLElement|null>(null);
  const restoreAccept = useRef(false);
  const declineTrigger = useRef<HTMLElement | null>(null);
  const restoreDecline = useRef(false);
  useLayoutEffect(() => {
    if (reviewing.startsWith("decline:")) keepOffer.current?.focus();
    else if (reviewing) backToOffer.current?.focus();
    if (!reviewing && restoreAccept.current) {
      restoreAccept.current = false;
      const origin = acceptTrigger.current?.querySelector<HTMLButtonElement>("[data-accept-review-trigger]");
      if (origin?.isConnected && !origin.disabled) origin.focus();
      else summary.current?.focus();
    }
    if (!reviewing && restoreDecline.current) {
      restoreDecline.current = false;
      const origin = declineTrigger.current?.querySelector<HTMLButtonElement>("[data-decline-trigger]");
      if (origin?.isConnected && !origin.disabled) origin.focus();
      else summary.current?.focus();
    }
  }, [reviewing]);
  function keep() {
    restoreDecline.current = true;
    setReviewing("");
  }
  function goBack() {
    restoreAccept.current = true;
    setReviewing("");
  }
  const [uncertain, setUncertain] = useState<Attempt | null>(null);
  const [now, setNow] = useState(0);
  const updateClock = useCallback((time: number) => {
    const focused = document.activeElement;
    const expiry = focused?.closest("article")?.querySelector<HTMLTimeElement>("[data-waitlist-offer-expiry]");
    if (expiry && Date.parse(expiry.dateTime) <= time) recoverOfferFocus(true);
    setNow(time);
  }, [recoverOfferFocus]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [readUnavailable, setReadUnavailable] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const retry = useRef<Attempt | null>(null);
  const background = useRef<AbortController | null>(null);
  const expire = useEffectEvent(() => onExpired());

  useEffect(() => () => operation.current?.abort(), []);
  const active = items?.filter(offer => offer.status === "offered" && hasTime(offer, now)) ?? [];
  const nearestExpiry = Math.min(...active.map(offer => Date.parse(offer.expires_at)));
  useEffect(() => {
    if (!Number.isFinite(nearestExpiry)) return;
    const timer = window.setTimeout(() => updateClock(Date.now()), Math.max(1, nearestExpiry-Date.now()));
    return () => window.clearTimeout(timer);
  }, [nearestExpiry, updateClock]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await request<unknown>(apiBase, endpoint, {sessionRef: session.session_id, signal});
      if (signal.aborted) return;
      const offers = parseOffers(response);
      updateClock(Date.now());
      setItems(offers);
      setReadUnavailable(false);
      setReviewing(previous => offers.some(item => item.status === "offered" &&
        (signature(item) === previous || declineSignature(item) === previous)) ? previous : "");
    } catch (cause) {
      if (!signal.aborted) {
        recoverOfferFocus();
        setItems(null);
        setReviewing("");
        setReadUnavailable(true);
      }
      throw cause;
    }
  }, [session.session_id, recoverOfferFocus, updateClock]);

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    let notBefore = 0;
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      if (!stopped && !document.hidden) timer = window.setTimeout(() => void poll(), delay);
    };
    async function poll() {
      if (stopped || document.hidden) return;
      if (Date.now() < notBefore) {schedule(notBefore-Date.now());return;}
      if (operation.current || background.current) {schedule(POLL_MS);return;}
      const controller = new AbortController();
      background.current = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => {timedOut = true;controller.abort();}, OFFER_READ_TIMEOUT_MS);
      let delay = POLL_MS;
      try {
        await load(controller.signal);
      } catch (cause) {
        if (!stopped && background.current === controller && !operation.current &&
            (!controller.signal.aborted || timedOut)) {
          // The banner should not advertise a stale offer after a failed refresh.
          recoverOfferFocus();
          setItems(null);
          setReviewing("");
          setReadUnavailable(true);
          if (cause instanceof ApiFailure && cause.status === 401) {stopped = true;expire();}
          else if (cause instanceof ApiFailure && cause.status === 429) {
            delay = Math.max(POLL_MS, (cause.retryAfter ?? 20)*1000);
            notBefore = Date.now()+delay;
          }
        }
      } finally {
        window.clearTimeout(timeout);
        if (background.current === controller) {background.current = null;schedule(delay);}
      }
    }
    function resume() {
      if (document.hidden) {
        window.clearTimeout(timer);
        background.current?.abort();
        background.current = null;
      } else {
        updateClock(Date.now());
        schedule(Math.max(0,notBefore-Date.now()));
      }
    }
    document.addEventListener("visibilitychange",resume);
    resume();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange",resume);
      window.clearTimeout(timer);
      background.current?.abort();
      background.current = null;
    };
  }, [load, recoverOfferFocus, updateClock]);

  function report(cause: unknown) {
    if (cause instanceof ApiFailure && cause.status === 401) {
      onExpired();
      return;
    }
    setError(cause instanceof Error ? cause.message : "Could not update appointment offers.");
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    background.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError("");
    try {
      await task(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) report(cause);
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function reload() {
    return run(async signal => {
      setReviewing("");
      const read = new AbortController();
      const abort = () => read.abort();
      signal.addEventListener("abort", abort, {once: true});
      const timer = window.setTimeout(() => {
        read.abort();
        if (signal.aborted) return;
        setItems(null);
        setReadUnavailable(true);
      }, OFFER_READ_TIMEOUT_MS);
      try {
        await refreshRead(read.signal);
      } finally {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    });
  }

  async function refreshRead(signal: AbortSignal) {
    await load(signal).catch(cause => {
      if (!signal.aborted && cause instanceof ApiFailure && cause.status === 401) onExpired();
    });
  }

  function accept(offer: Offer, currentTime: number | null) {
    if (operation.current) return;
    const current = retry.current;
    const sameAttempt = current && signature(current.offer) === signature(offer);
    if (currentTime === null ? !sameAttempt : (current || reviewing !== signature(offer) || offer.status !== "offered" || !hasTime(offer, currentTime))) return;
    const attempt = sameAttempt ? current : {offer, key: crypto.randomUUID()};
    retry.current = attempt;
    void run(async signal => {
      const version = offer.version;
      const path = endpoint + "/" + encodeURIComponent(offer.id) + "/accept";
      setNotice("");
      let booking: Booking;
      try {
        booking = await request<Booking>(apiBase, path, {method: "POST", sessionRef: session.session_id,
          signal, key: attempt.key, body: {expected_version: version}});
      } catch (cause) {
        if (signal.aborted) return;
        const definitive = cause instanceof ApiFailure && cause.status < 500 && cause.status !== 408 && cause.status !== 429;
        if (!definitive) {
          setUncertain(attempt);
          setReviewing("");
          setError("The booking response was not confirmed. Check this acceptance before taking another offer.");
          return;
        }
        retry.current = null;
        setUncertain(null);
        setReviewing("");
        if (cause instanceof ApiFailure && [404, 409, 410, 422].includes(cause.status)) {
          await load(signal).catch(() => undefined);
        }
        if (!signal.aborted) report(cause);
        return;
      }
      if (signal.aborted) return;
      retry.current = null;
      setUncertain(null);
      setReviewing("");
      // Never infer a booking from an offer or from the countdown.
      setItems(previous => previous?.map(item => item.id === offer.id ? {...item,status:"accepted"} : item) ?? null);
      setNotice("Appointment booked. Your booking reference is " + tokenLabel(booking.token_number) + ".");
      onAccepted(booking);
      if (!signal.aborted) await refreshRead(signal);
    });
  }

  function decline(offer: Offer, currentTime: number) {
    if (operation.current || retry.current || reviewing !== declineSignature(offer) || offer.status !== "offered" || !hasTime(offer, currentTime)) return;
    void run(async signal => {
      setNotice("");
      try {
        const result = await request<Offer>(apiBase, endpoint + "/" + encodeURIComponent(offer.id) + "/decline", {
          method: "PATCH", sessionRef: session.session_id, signal, body: {expected_version: offer.version},
        });
        if (signal.aborted) return;
        setItems(previous => previous?.map(item => item.id === offer.id ? {...item, ...result,status:"declined"} : item) ?? null);
        setReviewing("");
        setNotice("Offer declined. No appointment was booked.");
      } catch (cause) {
        if (signal.aborted) return;
        setReviewing("");
        if (!(cause instanceof ApiFailure) || [404, 409, 410, 422].includes(cause.status)) {
          await load(signal).catch(() => undefined);
        }
        if (!signal.aborted) report(cause);
        return;
      }
      await refreshRead(signal);
    });
  }

  return <section className="sq-section" aria-label="Waitlist offers">
    {active.length > 0 && !uncertain && <div className="sq-panel sq-list">
      <p className="sq-positive" role="status">{active.length === 1
        ? "You have an appointment offer." : `You have ${active.length} appointment offers.`}<br/>
        Nothing is booked until you confirm.</p>
      <button type="button" className="sq-outline" onClick={() => {
        if (details.current) details.current.open = true;
        summary.current?.focus();
      }}>See appointment offers</button>
    </div>}
  <details ref={details} className="sq-panel" onToggle={event => {
    if (event.currentTarget.open && !opened) {setOpened(true); if (!items) void reload();}
    if (!event.currentTarget.open) setReviewing("");
  }}>
    <summary ref={summary}>Appointment offers</summary>
    <p>An offer is not a booking. To book, review its time and confirm before it expires.</p>
    <div className="sq-actions">
      <button ref={refreshOffers} type="button" className="sq-outline" aria-disabled={busy} onClick={() => void reload()}>Refresh offers</button>
    </div>
    {notice && <p className="sq-positive" role="status">{notice}</p>}
    {error && <p className="sq-error" role="alert">{error}</p>}
    {readUnavailable && !busy && <p className="sq-error" role="alert">{unreadable}</p>}
    {busy && <p role="status">Checking appointment offers.</p>}
    {uncertain && <p>
      The acceptance for {uncertain.offer.business} / {uncertain.offer.service} still needs verification.{" "}
      <button type="button" className="sq-outline" disabled={busy}
        onClick={() => accept(uncertain.offer, null)}>Check acceptance</button>
    </p>}
    {items?.length === 0 && <p>No appointment offers yet.</p>}
    {items && items.length > 0 && <div className="sq-list">
      {items.map(offer => {
        const open = offer.status === "offered" && hasTime(offer, now);
        const actualStatus = offer.status === "offered" && !open ? "Expired" : statuses[offer.status];
        const confirming = open && reviewing === signature(offer);
        const confirmingDecline = open && reviewing === declineSignature(offer);
        const localSlot = formatTime(offer.starts_at, offer.timezone);
        const localExpiry = formatTime(offer.expires_at, offer.timezone);
        return <article key={offer.id} className="sq-panel" onKeyDown={event => {
          if (event.key === "Escape" && !busy) {
            if (confirmingDecline) {event.preventDefault();keep();}
            else if (confirming) {event.preventDefault();goBack();}
          }
        }}>
          <div><h3>{offer.business} / {offer.service}</h3>
            {offer.branch_name && <p>{offer.branch_name}</p>}
            <p>Appointment: <time dateTime={offer.starts_at}>{localSlot}</time> ({offer.timezone})</p>
            <p>Offer expires: <time data-waitlist-offer-expiry dateTime={offer.expires_at}>{localExpiry}</time> ({offer.timezone})</p>
            <p>{actualStatus}</p>
          </div>
          {open && <div className="sq-actions">
            {confirming ? <>
              <p>Confirm to book the {localSlot} appointment ({offer.timezone}).</p>
              <button data-waitlist-offer-review-control ref={backToOffer} type="button" className="sq-outline" style={{minHeight:44}} disabled={busy} onClick={goBack}>Go back</button>
              <button type="button" className="sq-primary" disabled={busy || Boolean(uncertain)}
                data-waitlist-offer-review-control onClick={() => accept(offer, Date.now())}>Confirm and book</button>
            </> : confirmingDecline ? <>
              <p>Declining releases this offer. No appointment will be booked.</p>
              <button data-waitlist-offer-review-control ref={keepOffer} type="button" className="sq-outline" disabled={busy} onClick={keep}>Keep offer</button>
              <button type="button" className="sq-outline" disabled={busy || Boolean(uncertain)}
                data-waitlist-offer-review-control onClick={() => decline(offer, Date.now())}>Confirm decline</button>
            </> : <>
              <button type="button" className="sq-primary" disabled={busy || Boolean(uncertain)}
                data-accept-review-trigger onClick={event => {
                  acceptTrigger.current=event.currentTarget.closest("article");
                  setReviewing(signature(offer));setNotice("");setError("");
                }}>Review offer</button>
              <button type="button" className="sq-outline" disabled={busy || Boolean(uncertain)}
                data-decline-trigger onClick={event => {declineTrigger.current = event.currentTarget.closest("article"); setReviewing(declineSignature(offer)); setNotice(""); setError("");}}>Decline offer</button>
            </>}
          </div>}
        </article>;
      })}
    </div>}
  </details>
  </section>;
}

export function AppointmentOffers(props: Props) {
  return <Offers key={props.session.session_id} {...props}/>;
}
