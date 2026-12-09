"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";

import { apiBase, ApiFailure, request } from "../../lib/schedule-api";

type Status = { status: "not_requested" | "requested"; submitted_at: string | null };
const endpoint = "/business-verification/request";
const testResultEndpoint = "/business-verification/test-result";
const testResultConfigured = process.env.NODE_ENV === "development"
  && process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_BUSINESS_REVIEW_TEST === "true";
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const noSubscription = () => () => {};

function isLocalTestResult() {
  if (!testResultConfigured || typeof window === "undefined" || !loopback.has(window.location.hostname)) return false;
  try {
    const api = new URL(apiBase || window.location.origin, window.location.origin);
    return (api.protocol === "http:" || api.protocol === "https:")
      && loopback.has(api.hostname) && !api.username && !api.password;
  } catch {
    return false;
  }
}

function resultLabel(result: unknown): string {
  if (result === null) return "No test decision recorded.";
  if (typeof result !== "object") return "";
  if ("decision" in result && "reason" in result) {
    if (result.decision === "approved" && result.reason === "details_confirmed") {
      return "Test approved: details confirmed.";
    }
    if (result.decision === "rejected" && result.reason === "details_mismatch") {
      return "Test rejected: details did not match.";
    }
    if (result.decision === "rejected" && result.reason === "insufficient_evidence") {
      return "Test rejected: insufficient evidence.";
    }
  }
  return "";
}

function VerificationTestResult({ tenant, sessionRef, onExpired }: {
  tenant: string; sessionRef: string; onExpired: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const expire = useEffectEvent(onExpired);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ result: unknown }>(apiBase, testResultEndpoint, {
      tenant, sessionRef, signal: controller.signal,
    }).then(data => {
      if (controller.signal.aborted) return;
      const label = resultLabel(data?.result);
      if (label) setMessage(label);
      else setFailure("Could not confirm the test decision.");
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiFailure && error.status === 401) expire();
      else setFailure("Could not load the test decision.");
    });
    return () => controller.abort();
  }, [tenant, sessionRef, attempt]);

  return <div role="group" aria-label="Local verification test result">
    <p>This test result does not verify your business publicly.</p>
    {failure
      ? <p role="alert">{failure}</p>
      : <p role="status">{message || "Checking test decision…"}</p>}
    <button type="button" className="sq-outline" onClick={() => {
      setMessage(""); setFailure(""); setAttempt(value => value + 1);
    }}>Refresh test decision</button>
  </div>;
}

const evidenceEndpoint = "/business-verification/test-evidence";
const sampleReference = /^TEST-[A-Z0-9]{8}$/;

function VerificationTestEvidence({ tenant, sessionRef, onExpired }: {
  tenant: string; sessionRef: string; onExpired: () => void;
}) {
  const [reference, setReference] = useState("");
  const [saved, setSaved] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const write = useRef<AbortController | null>(null);
  const expire = useEffectEvent(onExpired);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ evidence: { registry_reference: string } | null }>(apiBase, evidenceEndpoint,
      { tenant, sessionRef, signal: controller.signal },
    ).then(result => {
      if (controller.signal.aborted) return;
      const found = result?.evidence?.registry_reference;
      if (result?.evidence === null) setSaved("");
      else if (typeof found === "string" && sampleReference.test(found)) setSaved(found);
      else setError("Could not confirm the saved reference.");
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) expire();
      else setError("Could not load the synthetic evidence.");
    });
    return () => controller.abort();
  }, [tenant, sessionRef, attempt]);
  useEffect(() => () => write.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sampleReference.test(reference) || saved !== "" || busy || write.current || !isLocalTestResult()) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ registry_reference: string }>(apiBase, evidenceEndpoint, {
        tenant, sessionRef, method: "POST", signal: controller.signal, body: { registry_reference: reference },
      });
      if (controller.signal.aborted) return;
      if (result?.registry_reference !== reference) throw new Error("Reference not confirmed");
      setSaved(reference);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) onExpired();
      else {
        setSaved(undefined);
        setError(failure instanceof ApiFailure && failure.code === "ALREADY_DECIDED"
          ? "This request has already been decided."
          : "Could not confirm the submission. Reload the reference before trying again.");
      }
    } finally {
      if (write.current === controller) write.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div role="group" aria-label="Synthetic verification evidence">
    <p>Test only. Use a made-up registry reference, never a real registration number or document.</p>
    {error && <p className="sq-error" role="alert">{error}</p>}
    {saved ? <p role="status">Reference recorded: {saved}</p>
      : saved === "" ? <form className="sq-form" onSubmit={event => void submit(event)}>
        <label>Synthetic registry reference
          <input value={reference} placeholder="TEST-ABC12345" maxLength={13} disabled={busy}
            autoComplete="off" onChange={event => setReference(event.target.value)}/>
        </label>
        <button type="submit" className="sq-primary" disabled={busy || !sampleReference.test(reference)}>
          {busy ? "Recording…" : "Record test reference"}
        </button>
      </form> : error ? <button type="button" className="sq-outline" onClick={() => {
        setError(""); setAttempt(value => value + 1);
      }}>Reload test reference</button> : <p role="status">Checking synthetic evidence…</p>}
  </div>;
}

export function BusinessVerificationRequest({ tenant, sessionRef, onExpired }: {
  tenant: string; sessionRef: string; onExpired: () => void;
}) {
  const showTestResult = useSyncExternalStore(noSubscription, isLocalTestResult, () => false);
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
    {status?.status === "requested" && showTestResult
      && <>
        <VerificationTestEvidence key={"evidence:" + tenant + ":" + sessionRef}
          tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
        <VerificationTestResult key={"outcome:" + tenant + ":" + sessionRef}
          tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
      </>}
    {status?.status === "not_requested" && <form className="sq-form" onSubmit={event => void submit(event)}>
      <label className="sq-check">
        <input type="checkbox" checked={attested} disabled={busy} onChange={event => setAttested(event.target.checked)}/>
        I confirm that this business’s details are accurate.
      </label>
      <button type="submit" className="sq-primary" disabled={!attested || busy}>{busy ? "Submitting…" : "Request verification"}</button>
    </form>}
  </section>;
}
