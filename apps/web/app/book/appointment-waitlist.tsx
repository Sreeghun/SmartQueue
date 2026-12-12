"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, calendarDays, localDate, request } from "../../lib/schedule-api";
import type { Session } from "../../lib/schedule-api";

type Option = {service_id: string; business: string; service: string; timezone: string};
import styles from "./appointment-waitlist.module.css";

type Entry = {id: string; service_id: string; business: string; service: string; day: string; status: string; version: number};
type EntryPage = {items: Entry[]; next_after?: string | null};
type Props = {session: Session; onExpired: () => void};
export const appointmentWaitlistHeading = "customer-appointment-waitlist";
const endpoint = "/appointment-waitlist";
const pageSize = 25;
const waitlistEntriesPath = endpoint + "?limit=" + pageSize;
const unreadable = "Could not read the appointment waitlist. Try loading it again.";
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLabel = (row: unknown): row is Record<string, unknown> =>
  isRecord(row) && typeof row.service_id === "string" && Boolean(row.service_id) &&
  typeof row.business === "string" && typeof row.service === "string";

function optionsPage(value: unknown): {items: Option[]} {
  if (!isRecord(value) || !Array.isArray(value.items)) throw new Error(unreadable);
  return {items: value.items.map((row: unknown) => {
    if (!isLabel(row) || typeof row.timezone !== "string" || !row.timezone) throw new Error(unreadable);
    try { new Intl.DateTimeFormat("en-IN", {timeZone: row.timezone}); }
    catch { throw new Error(unreadable); }
    return row as Option;
  })};
}

function decodeEntry(row: unknown): Entry {
  if (!isLabel(row) || typeof row.id !== "string" || !row.id ||
      typeof row.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
      typeof row.status !== "string" || !["waiting", "cancelled", "expired", "fulfilled"].includes(row.status) ||
      typeof row.version !== "number" || !Number.isSafeInteger(row.version) || row.version < 1) throw new Error(unreadable);
  return row as Entry;
}

function entriesPage(value: unknown): EntryPage {
  if (!isRecord(value) || !Array.isArray(value.items) ||
      (value.next_after != null && typeof value.next_after !== "string")) throw new Error(unreadable);
  return {items: value.items.map(decodeEntry), next_after: value.next_after as EntryPage["next_after"]};
}

type Change =
  | {kind: "join"; serviceId: string; day: string}
  | {kind: "leave"; entry: Entry};

function verifyChangeReceipt(value: unknown, change: Change) {
  const receipt = decodeEntry(value);
  const matches = change.kind === "join"
    ? receipt.service_id === change.serviceId && receipt.day === change.day && receipt.status === "waiting"
    : receipt.id === change.entry.id && receipt.service_id === change.entry.service_id &&
      receipt.day === change.entry.day && receipt.status === "cancelled" && receipt.version === change.entry.version + 1;
  if (!matches) throw new Error("Waitlist receipt did not match the requested change.");
}

const nextCursor = (page: EntryPage) => page.next_after && page.next_after === page.items.at(-1)?.id
  ? page.next_after : null;

function displayDate(value: string) {
  const date = new Date(value + "T12:00:00Z");
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", {
    dateStyle: "long", timeZone: "UTC",
  }).format(date) : value;
}

function Waitlist({session, onExpired}: Props) {
  const prefix = useId();
  const [options, setOptions] = useState<Option[]>([]);
  const [items, setItems] = useState<Entry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [checkChanges, setCheckChanges] = useState(false);
  const [nextPage, setNextPage] = useState<string>();
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [serviceId, setServiceId] = useState("");
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [cancelReview, setCancelReview] = useState<Entry | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const reading = useRef<AbortController | null>(null);
  const expired = useRef(onExpired);
  useEffect(() => {expired.current = onExpired;}, [onExpired]);

  const report = useCallback((cause: unknown) => {
    if (cause instanceof ApiFailure && cause.status === 401) {
      expired.current();
      return;
    }
    setError(cause instanceof Error ? cause.message : "The appointment waitlist request failed.");
  }, []);

  const load = useCallback(async (entriesOnly = false) => {
    reading.current?.abort();
    const next = new AbortController();
    reading.current = next;
    setLoaded(false);
    setError("");
    try {
      const [choicesRaw, entriesRaw] = await Promise.all([
        entriesOnly ? null : request<unknown>(apiBase, endpoint + "/options?limit=" + pageSize, {signal: next.signal}),
        request<unknown>(apiBase, waitlistEntriesPath, {sessionRef: session.session_id, signal: next.signal}),
      ]);
      if (next.signal.aborted) return;
      const choices = entriesOnly ? null : optionsPage(choicesRaw);
      const entries = entriesPage(entriesRaw);
      if (choices) {
        setOptions(choices.items);
        setNextPage(choices.items.length === pageSize ? choices.items.at(-1)?.service_id : undefined);
      }
      setItems(entries.items);
      setOlderCursor(nextCursor(entries));
      setLoaded(true);
      setCheckChanges(false);
    } catch (cause) {
      if (!next.signal.aborted) report(cause);
    } finally {
      if (reading.current === next) reading.current = null;
    }
  }, [session.session_id, report]);

  useEffect(() => {
    const job = setTimeout(() => void load(), 0);
    return () => {clearTimeout(job); reading.current?.abort(); pending.current?.abort();};
  }, [load]);

  const selected = options.find(option => option.service_id === serviceId);
  const today = selected ? localDate(new Date().toISOString(), selected.timezone) : "";
  const cutoff = today ? calendarDays(today, 31).at(-1) : undefined;
  const active = items.filter(entry => entry.status === "waiting");
  const duplicate = active.some(entry => entry.service_id === serviceId && entry.day === day);
  const valid = Boolean(selected && /^\d{4}-\d{2}-\d{2}$/.test(day) && cutoff && day >= today && day <= cutoff);

  async function mutate(change: Change) {
    if (!loaded || pending.current || reading.current) return;
    const next = new AbortController();
    pending.current = next;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const joining = change.kind === "join";
      const path = joining ? endpoint : endpoint + "/" + encodeURIComponent(change.entry.id) + "/cancel";
      const receipt = await request<unknown>(apiBase, path, {
        method: joining ? "POST" : "PATCH",
        body: joining ? {service_id: change.serviceId, day: change.day} : {expected_version: change.entry.version},
        signal: next.signal, sessionRef: session.session_id,
        ...(joining ? {key: crypto.randomUUID()} : {}),
      });
      if (next.signal.aborted) return;
      verifyChangeReceipt(receipt, change);
      setNotice(joining ? "You joined the appointment waitlist. No appointment was reserved." : "Waitlist entry cancelled.");
      if (joining) setDay("");
      await load(true);
    } catch (cause) {
      if (next.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 409) {
        await load(true);
        if (!next.signal.aborted) report(cause);
      } else if (!(cause instanceof ApiFailure) || cause.status >= 500) {
        setLoaded(false);
        setCancelReview(null);
        setCheckChanges(true);
        setError("The waitlist change wasn’t confirmed. Check your entries before you try again.");
        heading.current?.focus();
      } else report(cause);
    } finally {
      if (pending.current === next) pending.current = null;
      if (!next.signal.aborted) setBusy(false);
    }
  }

  async function showMore() {
    if (!nextPage || pending.current || reading.current) return;
    const next = new AbortController();
    reading.current = next;
    setLoadingOptions(true);
    setError("");
    try {
      const raw = await request<unknown>(apiBase, endpoint + "/options?limit=" + pageSize +
        "&after=" + encodeURIComponent(nextPage), {signal: next.signal});
      if (next.signal.aborted) return;
      const result = optionsPage(raw);
      setOptions(previous => [...previous, ...result.items]);
      setNextPage(result.items.length === pageSize ? result.items.at(-1)?.service_id : undefined);
    } catch (cause) {
      if (!next.signal.aborted) report(cause);
    } finally {
      if (reading.current === next) reading.current = null;
      if (!next.signal.aborted) setLoadingOptions(false);
    }
  }

  async function loadOlder() {
    if (!olderCursor || pending.current || reading.current) return;
    const next = new AbortController();
    reading.current = next;
    setLoadingEntries(true);
    setError("");
    try {
      const raw = await request<unknown>(apiBase, waitlistEntriesPath + "&after=" + encodeURIComponent(olderCursor),
        {sessionRef: session.session_id, signal: next.signal});
      if (next.signal.aborted) return;
      const page = entriesPage(raw);
      setItems(previous => {
        const ids = new Set(previous.map(entry => entry.id));
        return [...previous, ...page.items.filter(entry => {
          if (ids.has(entry.id)) return false;
          ids.add(entry.id);
          return true;
        })];
      });
      const cursor = nextCursor(page);
      setOlderCursor(cursor === olderCursor ? null : cursor);
    } catch (cause) {
      if (!next.signal.aborted) report(cause);
    } finally {
      if (reading.current === next) reading.current = null;
      if (!next.signal.aborted) setLoadingEntries(false);
    }
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || duplicate) return;
    void mutate({kind: "join", serviceId, day});
  }

  async function cancel(entry: Entry) {
    if (busy || pending.current || reading.current || cancelReview?.id !== entry.id ||
        cancelReview.version !== entry.version || entry.status !== "waiting") return;
    setCancelReview(null);
    heading.current?.focus();
    await mutate({kind: "leave", entry});
  }

  return <section className="sq-section" aria-labelledby={appointmentWaitlistHeading}>
    <h2 id={appointmentWaitlistHeading} ref={heading} tabIndex={-1}>Appointment waitlist</h2>
    <p>Join for a service and date, even when appointments are sold out. Joining does not reserve or confirm an appointment. Check Appointment offers for any slot held for you. No external notification is sent.</p>
    {notice && <p role="status" className="sq-positive">{notice}</p>}
    {error && <p role="alert" className="sq-error">{error}</p>}
    {!loaded ? <div className="sq-actions">
      {error ? <button type="button" className="sq-outline" disabled={busy} onClick={() => {
        if (checkChanges) heading.current?.focus();
        void load(checkChanges);
      }}>{checkChanges ? "Check waitlist entries" : "Reload waitlist"}</button>
        : <p role="status">Loading appointment waitlist.</p>}
    </div> : <>
      {options.length === 0 ? <p>No services are accepting waitlist entries right now.</p>
        : <form className="sq-form" onSubmit={join}>
          <label htmlFor={prefix + "-service"}>Waitlist service</label>
          <select id={prefix + "-service"} value={serviceId} disabled={busy} required
            onChange={event => {setServiceId(event.target.value); setDay(""); setNotice(""); setError("");}}>
            <option value="">Choose a service</option>
            {options.map(option => <option key={option.service_id} value={option.service_id}>
              {option.business} / {option.service}
            </option>)}
          </select>
          <label htmlFor={prefix + "-date"}>Preferred date</label>
          <input type="date" id={prefix + "-date"} aria-describedby={prefix + "-date-help"}
            value={day} min={today || undefined} max={cutoff} disabled={busy || !selected} required
            onChange={event => {setDay(event.target.value); setNotice(""); setError("");}} />
          <small id={prefix + "-date-help"}>{selected && cutoff
            ? "Pick a date from " + displayDate(today) + " to " + displayDate(cutoff) + " in the business timezone (" + selected.timezone + ")."
            : "Choose a service to see dates in its business timezone."}</small>
          {duplicate && <p role="status">You already joined for this service and date.</p>}
          <button className="sq-primary" type="submit" disabled={busy || loadingOptions || loadingEntries || !valid || duplicate}>Join waitlist</button>
        </form>}
      {nextPage && <button type="button" className="sq-outline" disabled={busy || loadingOptions || loadingEntries}
        onClick={() => void showMore()}>{loadingOptions ? "Loading services" : "Load more services"}</button>}
      <h3>Your waitlist entries</h3>
      {items.length === 0 ? <p>You do not have any appointment waitlist entries.</p>
        : <div className="sq-list">
          {items.map(entry => {
            const label = entry.business + " / " + entry.service;
            const entryDate = displayDate(entry.day);
            const labelStatus = entry.status === "cancelled" ? "Cancelled" : entry.status === "expired" ? "Expired" : entry.status === "fulfilled" ? "Booked" : "Waiting";
            const reviewing = cancelReview?.id === entry.id && cancelReview.version === entry.version;
            const reviewId = prefix + "-cancel-" + entry.id;
            return <article key={entry.id} className={styles.entry}>
              <div><strong>{label}</strong><p>{entryDate} · {labelStatus}</p></div>
              {entry.status === "waiting" && <div className={styles.review}>
                <button type="button" className="sq-outline" disabled={busy || loadingEntries || loadingOptions}
                  aria-label={(reviewing ? "Keep my place for " : "Cancel waitlist entry for ") + label + " on " + entryDate}
                  aria-expanded={reviewing} aria-controls={reviewId}
                  onClick={() => setCancelReview(reviewing ? null : entry)}>
                  {reviewing ? "Keep my place" : "Cancel waitlist entry"}
                </button>
                <div id={reviewId} className={styles.confirmation} hidden={!reviewing}>
                  <p>Leaving removes your place for this service and date. Your booked appointments won’t change.</p>
                  <button type="button" className="sq-outline" disabled={busy || loadingEntries || loadingOptions}
                    onClick={() => void cancel(entry)}>Confirm leaving waitlist</button>
                </div>
              </div>}
            </article>;
          })}
        </div>}
      {olderCursor && <button type="button" className="sq-outline" disabled={busy || loadingOptions || loadingEntries}
        onClick={() => void loadOlder()}>{loadingEntries ? "Loading older entries…" : "Load older waitlist entries"}</button>}
    </>}
  </section>;
}

export function AppointmentWaitlist(props: Props) {
  return <Waitlist key={props.session.session_id} {...props} />;
}
