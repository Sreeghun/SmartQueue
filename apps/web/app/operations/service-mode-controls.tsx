"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, ServiceMode, Session, Tenant } from "../../lib/schedule-api";
import styles from "./service-mode-controls.module.css";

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readMode(value: unknown, id: string): {mode: ServiceMode; mode_version: number} | null {
  if (!isRecord(value) || value.id !== id || value.active !== true ||
      typeof value.mode !== "string" || !Object.hasOwn(labels, value.mode) ||
      typeof value.mode_version !== "number" || !Number.isSafeInteger(value.mode_version) ||
      value.mode_version < 1 || value.mode_version > 2_147_483_647) return null;
  return {mode: value.mode as ServiceMode, mode_version: value.mode_version};
}

const blockedChanges = new Map([
  ["QUEUE_MODE_NEEDS_RESERVE", "Set up an available future walk-in reserve before switching to Walk-ins only."],
  ["QUEUE_MODE_NEEDS_COUNTER", "Assign active staff to a counter for this service before switching to Walk-ins only."],
  ["QUEUE_SESSION_EXISTS", "Close this service's open or paused queue before switching to Appointments only."],
]);

type ServiceModeControlsProps = {services: Service[]; session: Session; tenant: Tenant; onChanged: () => void};

function ServiceModeRow({service,session,tenant,onChanged}: Omit<ServiceModeControlsProps, "services"> & {service: Service}) {
  const id = useId();
  const [saved, setSaved] = useState<Pick<Service, "mode" | "mode_version">>();
  const [draft, setDraft] = useState<{mode: ServiceMode; version: number}>();
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<"check" | "unavailable">();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const operation = useRef<AbortController | null>(null);
  const pendingFocus = useRef(false);
  const focusSaved = useRef(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const savedNotice = useRef<HTMLParagraphElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const check = useRef<HTMLButtonElement>(null);
  const current = saved && (saved.mode_version ?? -1) >= (service.mode_version ?? -1) ? saved : service;
  const version = current.mode_version;
  const currentMode = current.mode ?? "hybrid";
  const selected = draft?.version === version ? draft?.mode ?? currentMode : currentMode;
  useEffect(() => () => operation.current?.abort(), []);
  useEffect(() => {
    if (busy || !pendingFocus.current) return;
    pendingFocus.current = false;
    if (document.activeElement === document.body || document.activeElement === check.current) {
      (recovery === "check" ? check.current : select.current)?.focus({preventScroll:true});
    }
  }, [busy, recovery, error, notice]);

  useEffect(() => {
    if (busy || !focusSaved.current) return;
    focusSaved.current = false;
    if (document.activeElement === document.body || document.activeElement === saveButton.current) {
      savedNotice.current?.focus();
    }
  }, [busy, notice]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tenant.role !== "owner" || operation.current || version === undefined || selected === currentMode || recovery) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const response = await request<unknown>(apiBase, "/services/" + encodeURIComponent(service.id) + "/mode", {
        method: "PATCH", tenant: tenant.id, sessionRef: session.session_id, signal: controller.signal,
        body: {mode: selected, expected_version: version},
      });
      if (controller.signal.aborted) return;
      const updated = readMode(response, service.id);
      if (!updated || updated.mode !== selected || updated.mode_version !== version + 1) {
        throw new Error("Unconfirmed service mode receipt");
      }
      focusSaved.current = document.activeElement === saveButton.current;
      setSaved(updated);
      setDraft(undefined);
      setNotice("Service mode saved.");
      onChanged();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const blocked = cause instanceof ApiFailure && cause.status === 409 ? blockedChanges.get(cause.code) : undefined;
      if (blocked) {
        setError(blocked);
      } else if (cause instanceof ApiFailure && ([401, 403, 404].includes(cause.status) || cause.code === "SERVICE_INACTIVE")) {
        setRecovery("unavailable");
        setError("Service mode editing is no longer available. Reopen the workspace to check your access.");
      } else {
        setRecovery("check");
        pendingFocus.current = document.activeElement === saveButton.current;
        setError(cause instanceof ApiFailure && cause.code === "STALE_VERSION"
          ? "The service mode changed. Check the current mode before editing again."
          : "Could not confirm the save. Check the current mode before making another change.");
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function checkCurrent() {
    if (operation.current || recovery !== "check" || version === undefined) return;
    const controller = new AbortController();
    operation.current = controller;
    pendingFocus.current = true;
    setBusy(true);
    try {
      const response = await request<unknown>(apiBase, "/services", {
        tenant: tenant.id, sessionRef: session.session_id, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!isRecord(response) || !Array.isArray(response.items)) throw new Error("Invalid services response");
      const matches = response.items.filter((item: unknown) => isRecord(item) && item.id === service.id);
      if (!matches.length || (matches.length === 1 && matches[0].active === false)) {
        setRecovery("unavailable");
        setError("This service is no longer available for mode editing.");
        return;
      }
      const fresh = matches.length === 1 ? readMode(matches[0], service.id) : null;
      if (!fresh || fresh.mode_version < version || (fresh.mode_version === version && fresh.mode !== currentMode)) {
        throw new Error("Unconfirmed current service mode");
      }
      setSaved(fresh);
      setDraft(undefined);
      setRecovery(undefined);
      setError("");
      setNotice("Current mode checked. Review it before making a new change.");
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiFailure && [401, 403, 404].includes(cause.status)) {
          setRecovery("unavailable");
          setError("Service mode editing is no longer available. Reopen the workspace to check your access.");
        } else {
          setError("Could not check the current mode. Try Check current mode again.");
        }
      }
    } finally {
      if (operation.current === controller) operation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function choose(value: string) {
    if (version === undefined || !Object.prototype.hasOwnProperty.call(labels, value)) return;
    setDraft({mode: value as ServiceMode, version});
    setNotice("");
    setError("");
  }

  return <form className={`sq-form ${styles.mode}`} onSubmit={(event) => void save(event)} aria-label={service.name + " service mode"}>
    <p><strong>{service.name}</strong> · {recovery ? "Current mode not confirmed" : "Current mode: " + labels[currentMode]}</p>
    {version === undefined ? <p>Mode settings are not available for this service yet.</p> : <>
      <label htmlFor={id}>Mode for {service.name}</label>
      <select ref={select} id={id} aria-describedby={id + "-help"} value={selected} onChange={(event) => choose(event.target.value)} disabled={busy || !!recovery}>
        {Object.entries(labels).map(([mode,label]) => <option key={mode} value={mode}>{label}</option>)}
      </select>
      <p id={id + "-help"}>{explanations[selected]}</p>
      <div className="sq-actions">
        <button type="submit" className="sq-primary" ref={saveButton} aria-disabled={busy} disabled={!!recovery || selected === currentMode}>
          {busy ? "Saving…" : "Save service mode"}
        </button>
        {recovery === "check" && <button ref={check} type="button" className="sq-outline" aria-disabled={busy}
          onClick={() => void checkCurrent()}>Check current mode</button>}
      </div>
    </>}
    {error && <p className="sq-error" role="alert">{error}</p>}
    {notice && <p ref={savedNotice} tabIndex={-1} className="sq-positive" role="status">{notice}</p>}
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
