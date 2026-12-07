"use client";

import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, ServiceMode, Session, Tenant } from "../../lib/schedule-api";

const labels: Record<ServiceMode, string> = {
  hybrid: "Appointments and walk-ins",
  appointment_only: "Appointments only",
  queue_only: "Walk-ins only",
};

const explanations: Record<ServiceMode, string> = {
  hybrid: "Accept new appointments and walk-ins when each has capacity.",
  appointment_only: "Block new walk-ins. Appointment booking and existing appointments continue as usual.",
  queue_only: "Block new appointments. Already-booked appointments stay in place. A future staffed walk-in reserve is required.",
};

type ServiceModeControlsProps = {services: Service[]; session: Session; tenant: Tenant; onChanged: () => void};

function ServiceModeRow({service,session,tenant,onChanged}: Omit<ServiceModeControlsProps, "services"> & {service: Service}) {
  const id = useId();
  const [saved, setSaved] = useState<Service>();
  const [draft, setDraft] = useState<{mode: ServiceMode; version: number}>();
  const [busy, setBusy] = useState(false);
  const [conflictedVersion, setConflictedVersion] = useState<number>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const saving = useRef(false);
  const current = saved && (saved.mode_version ?? -1) >= (service.mode_version ?? -1) ? saved : service;
  const version = current.mode_version;
  const currentMode = current.mode ?? "hybrid";
  const conflict = conflictedVersion !== undefined && conflictedVersion === version;
  const selected = draft?.version === version ? draft?.mode ?? currentMode : currentMode;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tenant.role !== "owner" || saving.current || version === undefined || selected === currentMode || conflict) return;
    saving.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const updated = await request<Service>(apiBase, "/services/" + encodeURIComponent(service.id) + "/mode", {
        method: "PATCH", tenant: tenant.id, sessionRef: session.session_id,
        body: {mode: selected, expected_version: version},
      });
      setSaved(updated);
      setDraft(undefined);
      setNotice("Service mode saved.");
      onChanged();
    } catch (cause) {
      if (cause instanceof ApiFailure && cause.status === 409 && /stale|version|modified/i.test(cause.code + " " + cause.message)) {
        setConflictedVersion(version);
        setError("The service changed since you opened it. Refresh the services, then choose the mode again.");
        onChanged();
      } else {
        setError(cause instanceof Error ? cause.message : "The service mode could not be saved.");
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function choose(value: string) {
    if (version === undefined || !Object.prototype.hasOwnProperty.call(labels, value)) return;
    setDraft({mode: value as ServiceMode, version});
    setNotice("");
    setError("");
  }

  return <form className="sq-form" onSubmit={(event) => void save(event)} aria-label={service.name + " service mode"}>
    <p><strong>{service.name}</strong> · Current mode: {labels[currentMode]}</p>
    {version === undefined ? <p>Mode settings are not available for this service yet.</p> : <>
      <label htmlFor={id}>Mode for {service.name}</label>
      <select id={id} aria-describedby={id + "-help"} value={selected} onChange={(event) => {
        setConflictedVersion(undefined);
        choose(event.target.value);
      }} disabled={busy || conflict}>
        {Object.entries(labels).map(([mode,label]) => <option key={mode} value={mode}>{label}</option>)}
      </select>
      <p id={id + "-help"}>{explanations[selected]}</p>
      <div className="sq-actions">
        <button type="submit" className="sq-primary" disabled={busy || conflict || selected === currentMode}>
          {busy ? "Saving…" : "Save service mode"}
        </button>
        {conflict && <button type="button" className="sq-outline" onClick={onChanged}>Refresh services</button>}
      </div>
    </>}
    {error && (conflictedVersion === undefined || conflict) && <p className="sq-error" role="alert">{error}</p>}
    {notice && <p className="sq-positive" role="status">{notice}</p>}
  </form>;
}

export function ServiceModeControls({services,session,tenant,onChanged}: ServiceModeControlsProps) {
  if (tenant.role !== "owner") return null;
  return <section className="sq-card" aria-label="Service modes">
    <h2>Service modes</h2>
    <p>Choose whether each service accepts new appointments, walk-ins, or both.</p>
    {services.length === 0 && <p>No services are available.</p>}
    {services.map((service) => <ServiceModeRow key={tenant.id + ":" + service.id}
      service={service} session={session} tenant={tenant} onChanged={onChanged} />)}
  </section>;
}
