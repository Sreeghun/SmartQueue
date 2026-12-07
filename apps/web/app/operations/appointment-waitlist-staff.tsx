"use client";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, localDate, request } from "../../lib/schedule-api";
import type { Service, Session, Tenant } from "../../lib/schedule-api";

type Entry = {id: string; status: "waiting" | "cancelled" | "expired" | "fulfilled"};
type Props = {services: Service[]; session: Session; tenant: Tenant; onExpired: () => void};

export function AppointmentWaitlistStaff({services, session, tenant, onExpired}: Props) {
  const [service, setService] = useState("");
  const [day, setDay] = useState(() => localDate(new Date().toISOString(), tenant.timezone));
  const [result, setResult] = useState<{service: string; day: string; waiting: number} | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const selected = services.find(item => item.id === service);
  function clear() {
    pending.current?.abort();
    pending.current = null;
    setResult(null);
    setError("");
    setBusy(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !day || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setResult(null);
    setError("");
    setBusy(true);
    try {
      const params = new URLSearchParams({service_id: selected.id, day});
      const response = await request<{items: Entry[]}>(apiBase, "/appointment-waitlist/staff?" + params, {
        sessionRef: session.session_id, tenant: tenant.id, signal: controller.signal
      });
      if (!controller.signal.aborted) setResult({service: selected.name, day, waiting: response.items.filter(item => item.status === "waiting").length});
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiFailure && cause.status === 401) onExpired();
      else setError("Could not load the appointment waitlist. Please try again.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return <section className="sq-panel" aria-labelledby="staff-waitlist-title">
    <h2 id="staff-waitlist-title">Appointment waitlist</h2>
    <p>Look up how many customers are waiting for a service and date. Joining the waitlist does not reserve a slot.</p>
    <form onSubmit={submit}>
      <label>Waitlist service<select required value={service} onChange={event => {clear(); setService(event.target.value);}}>
        <option value="">Choose a service</option>
        {services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Waitlist date ({tenant.timezone})<input required type="date" value={day} onChange={event => {clear(); setDay(event.target.value);}}/></label>
      <button className="sq-outline" disabled={!selected || !day || busy}>{busy ? "Loading waitlist" : "View waitlist"}</button>
    </form>
    {error && <p role="alert" className="sq-error">{error}</p>}
    {result && <p role="status"><strong>{result.waiting} {result.waiting === 1 ? "customer" : "customers"} waiting</strong> for {result.service} on {result.day}.</p>}
  </section>;
}
