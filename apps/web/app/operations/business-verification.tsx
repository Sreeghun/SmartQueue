"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { apiBase, ApiFailure, request } from "../../lib/schedule-api";

type Status = { status: "not_requested" | "requested"; submitted_at: string | null };
const endpoint = "/business-verification/request";

export function BusinessVerificationRequest({ tenant, sessionRef, onExpired }: {
  tenant: string; sessionRef: string; onExpired: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attested, setAttested] = useState(false);
  const [revision, setRevision] = useState(0);
  const write = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request<Status>(apiBase, endpoint, { tenant, sessionRef, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setStatus(value); })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiFailure && failure.status === 401) onExpired();
        else setError("Could not load the verification request. Try again.");
      });
    return () => controller.abort();
  }, [tenant, sessionRef, onExpired, revision]);

  useEffect(() => () => write.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attested || status?.status !== "not_requested" || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    setError("");
    try {
      const next = await request<Status>(apiBase, endpoint, {
        tenant, sessionRef, method: "POST", body: { attested: true }, signal: controller.signal,
      });
      if (!controller.signal.aborted && next.status === "requested") setStatus(next);
      else if (!controller.signal.aborted) setError("The verification request was not confirmed.");
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) onExpired();
      else {
        setStatus(null);
        setError("The request could not be confirmed. Check its status before trying again.");
      }
    } finally {
      if (write.current === controller) {
        write.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  return <section className="sq-panel" aria-labelledby="wf-business-verification">
    <h3 id="wf-business-verification">Business verification</h3>
    <p>Request a review of the business details already on file. Submitting a request doesn’t verify the business or change booking availability.</p>
    {error && <p className="sq-error" role="alert">{error}</p>}
    {!status && (error
      ? <button type="button" className="sq-outline" onClick={() => { setError(""); setRevision(value => value + 1); }}>Check request status</button>
      : <p role="status">Checking verification request…</p>)}
    {status?.status === "requested" && <p role="status">Request received. Your business is not verified.</p>}
    {status?.status === "not_requested" && <form className="sq-form" onSubmit={event => void submit(event)}>
      <label className="sq-check">
        <input type="checkbox" checked={attested} disabled={busy} onChange={event => setAttested(event.target.checked)}/>
        I confirm that this business’s details are accurate.
      </label>
      <button type="submit" className="sq-primary" disabled={!attested || busy}>{busy ? "Submitting…" : "Request verification"}</button>
    </form>}
  </section>;
}
