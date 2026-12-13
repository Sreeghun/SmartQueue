"use client";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, localDate, request } from "../../lib/schedule-api";
import type { Service, Session, Tenant } from "../../lib/schedule-api";
import styles from "./appointment-waitlist-staff.module.css";

const staffReadLimit = 100;
const countTimeoutMs = 10_000;
const retryMessage = "Could not load the waitlist count. Select View waitlist to try again.";
type CountRequest = {controller: AbortController; timeout: ReturnType<typeof setTimeout>};
function abortCount(read: CountRequest | null) {
  if (!read) return;
  clearTimeout(read.timeout);
  read.controller.abort();
}
const waitlistStates = new Set(["waiting", "cancelled", "expired", "fulfilled"]);

function waitlistCount(body: unknown, service: string, day: string) {
  if (!body || typeof body !== "object" || !("items" in body) || !Array.isArray(body.items)
      || body.items.length > staffReadLimit) return null;
  const seen = new Set<string>();
  let count = 0;
  for (const item of body.items as unknown[]) {
    if (!item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string" || !item.id.trim()
        || !("status" in item) || typeof item.status !== "string" || !waitlistStates.has(item.status)
        || !("service_id" in item) || item.service_id !== service || !("day" in item) || item.day !== day
        || seen.has(item.id)) return null;
    seen.add(item.id);
    if (item.status === "waiting") count++;
  }
  return count;
}
type Props = {services: Service[]; session: Session; tenant: Tenant; onExpired: () => void};

export function AppointmentWaitlistStaff({services, session, tenant, onExpired}: Props) {
  const [service, setService] = useState("");
  const [day, setDay] = useState(() => localDate(new Date().toISOString(), tenant.timezone));
  const [result, setResult] = useState<{service: string; day: string; waiting: number} | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<CountRequest | null>(null);
  useEffect(() => () => abortCount(pending.current), []);
  const selected = services.find(item => item.id === service);
  function clear() {
    abortCount(pending.current);
    pending.current = null;
    setResult(null);
    setError("");
    setBusy(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !day || pending.current) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      if (pending.current?.controller !== controller) return;
      pending.current = null;
      controller.abort();
      setError("The waitlist count did not load in time. Select View waitlist to try again.");
      setBusy(false);
    }, countTimeoutMs);
    pending.current = {controller, timeout};
    setResult(null);
    setError("");
    setBusy(true);
    try {
      const params = new URLSearchParams({service_id: selected.id, day, limit: String(staffReadLimit)});
      const response = await request<unknown>(apiBase, "/appointment-waitlist/staff?" + params, {
        sessionRef: session.session_id, tenant: tenant.id, signal: controller.signal
      });
      if (controller.signal.aborted) return;
      const waiting = waitlistCount(response, selected.id, day);
      if (waiting === null) throw new Error("Invalid staff waitlist response");
      setResult({service: selected.name, day, waiting});
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 401) onExpired();
      else setError(retryMessage);
    } finally {
      clearTimeout(timeout);
      if (pending.current?.controller === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return <section className={`sq-panel ${styles.panel}`} aria-labelledby="staff-waitlist-title">
    <h2 id="staff-waitlist-title">Appointment waitlist</h2>
    <p>Look up how many customers are waiting for a service and date. Joining the waitlist does not reserve a slot.</p>
    <form className="sq-form" onSubmit={submit}>
      <label>Waitlist service<select required value={service} onChange={event => {clear(); setService(event.target.value);}}>
        <option value="">Choose a service</option>
        {services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Waitlist date ({tenant.timezone})<input required type="date" value={day} onChange={event => {clear(); setDay(event.target.value);}}/></label>
      <button className="sq-outline" disabled={!selected || !day} aria-disabled={busy}>View waitlist</button>
    </form>
    {error && <p role="alert" className="sq-error">{error}</p>}
    <div role="status">
      {busy && <p>Loading waitlist count…</p>}
      {result && <p><strong>{result.waiting === staffReadLimit ? "At least " : ""}{result.waiting} {result.waiting === 1 ? "customer" : "customers"} waiting</strong> for {result.service} on {result.day}.</p>}
    </div>
  </section>;
}
