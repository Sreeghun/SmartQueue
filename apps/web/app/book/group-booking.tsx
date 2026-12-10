"use client";

import {isGroupReceiptList} from "../../../../packages/schedule-client/group-receipt-list";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiBase, ApiFailure, bookingGroupsPath, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { GroupBookingPreview, GroupBookingReceipt, GroupBookingRequest, Session, Slot } from "../../lib/schedule-api";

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
        const result = await request<GroupBookingPreview>(apiBase, bookingGroupsPath + "/preview", {
          method: "POST", sessionRef: session.session_id, body: payload,
        });
        setPreview(result);
        return;
      }
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() };
      const receipt = await request<GroupBookingReceipt>(apiBase, bookingGroupsPath, {
        method: "POST", sessionRef: session.session_id, key: attempt.current.key, body: payload,
      });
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

export function PrivateGroupReceipts({ session, recent, revision, onExpired, onChanged }: {
  session: Session;
  recent: GroupBookingReceipt | null;
  revision: number;
  onExpired: () => void;
  onChanged: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const [groups, setGroups] = useState<GroupBookingReceipt[] | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const expired = useEffectEvent(onExpired);
  const visible = opened || recent !== null;
  const sessionRef = session.session_id;
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    request<unknown>(apiBase, bookingGroupsPath, { sessionRef, signal: controller.signal })
      .then(rows => {
        if (controller.signal.aborted) return;
        if(!isGroupReceiptList(rows))throw new Error("Invalid group receipt response.");
        setGroups(rows);
        setError("");
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setGroups(null);
        if (cause instanceof ApiFailure && cause.status === 401) expired();
        else setError("Could not load group bookings.");
      });
    return () => controller.abort();
  }, [visible, sessionRef, revision, reload, recent]);

  const displayed = error ? null : recent && !groups?.some(group => group.id === recent.id) ? [recent, ...(groups ?? [])] : groups;
  return <section aria-label="Private group receipts" className="sq-panel sq-form">
    <h3>Group bookings</h3>
    {!visible && <button type="button" className="sq-outline" onClick={() => setOpened(true)}>View group bookings</button>}
    {visible && <>
      {error && <p role="alert" className="sq-error">{error} <button type="button" className="sq-outline" onClick={() => setReload(n => n + 1)}>Retry group bookings</button></p>}
      {!displayed && !error && <p role="status">Loading group bookings…</p>}
      {displayed?.length === 0 && <p>No group appointments booked yet.</p>}
      {displayed?.map(group => {
        const first = group.items[0];
        if (!first) return null;
        return <details key={group.id} className="wf-config-card">
          <summary>{first.slot.business} · {group.items.length} appointments · {tokenLabel(first.token_number)}</summary>
          <FinishEstimate estimate={group} timezone={first.slot.timezone}/>
          <ul className="sq-list">{[...group.items].sort(byStart).map(item => <li key={item.id}>
            <strong>{item.slot.service} · {item.dependent?.name ?? "Myself"}</strong>
            <p>{formatTime(item.slot.starts_at, item.slot.timezone)}{item.slot.branch_name && ` · ${item.slot.branch_name}`}</p>
            <p>{tokenLabel(item.token_number)} · {item.status.replaceAll("_", " ")}</p>
          </li>)}</ul>
          <GroupCancellation key={group.items.map(item=>item.id+":"+item.version).join("|")} group={group} sessionRef={sessionRef} onExpired={onExpired} onCancelled={()=>{setReload(n=>n+1);onChanged();}}/><GroupRescheduleAction key={"move:"+group.items.map(item=>item.id+":"+item.version).join("|")} group={group} sessionRef={sessionRef} onExpired={onExpired} onMoved={receipt=>{setGroups(rows=>rows?.map(row=>row.id===receipt.id?receipt:row)??[receipt]);setReload(n=>n+1);onChanged();}}/><p>To change or cancel just one time, use that appointment in My bookings.</p>
        </details>;
      })}
    </>}
  </section>;
}
