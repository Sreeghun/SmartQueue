"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";

import { apiBase, ApiFailure, request } from "../../lib/schedule-api";

type Status = { status: "not_requested" | "requested"; submitted_at: string | null };
function parseStatus(value: unknown): Status | null {
  if (!value || typeof value !== "object") return null;
  const { status, submitted_at: at } = value as Record<string, unknown>;
  if (status === "not_requested" && at === null) return { status, submitted_at: null };
  if (status !== "requested" || typeof at !== "string"
    || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(at)
    || !Number.isFinite(Date.parse(at))) return null;
  const day = at.slice(0, 10);
  if (new Date(day).toISOString().slice(0, 10) !== day) return null;
  return { status, submitted_at: at };
}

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
    {error && !checking && <p className="sq-error" role="alert">{error}</p>}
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
  const [checking, setChecking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const received = useRef<HTMLParagraphElement>(null);
  const redirectFocus = useRef(false);
  const expire = useEffectEvent(onExpired);

  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    void request<unknown>(apiBase, endpoint, { tenant, sessionRef, signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        const next = parseStatus(value);
        if (!next) throw new Error("Invalid response");
        setStatus(next);
        setError("");
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiFailure && failure.status === 401) expire();
        else setError("Could not load the verification request. Try again.");
      })
      .finally(() => {
        if (pending.current === controller) {
          pending.current = null;
          if (revision > 0) setChecking(false);
        }
      });
    return () => {
      controller.abort();
      pending.current?.abort();
      pending.current = null;
    };
  }, [tenant, sessionRef, revision]);

  useEffect(() => {
    if (!redirectFocus.current || busy || checking) return;
    redirectFocus.current = false;
    const active = document.activeElement;
    if (active !== document.body && !panel.current?.contains(active)) return;
    (status?.status === "requested" ? received.current
      : status?.status === "not_requested" ? checkbox.current : retry.current)?.focus();
  }, [status, error, busy, checking]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!attested || status?.status !== "not_requested" || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    redirectFocus.current = !!panel.current?.contains(document.activeElement);
    setBusy(true);
    setAttested(false);
    setError("");
    try {
      const result = await request<unknown>(apiBase, endpoint, {
        tenant, sessionRef, method: "POST", body: { attested: true }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const next = parseStatus(result);
      if (next?.status !== "requested") throw new Error("Unconfirmed request");
      setStatus(next);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setStatus(null);
      if (failure instanceof ApiFailure && failure.status === 401) onExpired();
      else setError("The request could not be confirmed. Check its status before trying again.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  return <section ref={panel} className="sq-panel" aria-labelledby="wf-business-verification">
    <h3 id="wf-business-verification">Business verification</h3>
    <p>Request a review of the business details already on file. Submitting a request doesn’t verify the business or change booking availability.</p>
    {error && !checking && <p className="sq-error" role="alert">{error}</p>}
    {!status && (error
      ? <button ref={retry} type="button" className="sq-outline" aria-disabled={checking}
        onClick={() => {
          if (checking || pending.current) return;
          redirectFocus.current = document.activeElement === retry.current;
          setChecking(true);
          setRevision(value => value + 1);
        }}>{checking ? "Checking request status…" : "Check request status"}</button>
      : <p role="status">Checking verification request…</p>)}
    {status?.status === "requested" && <p role="status" ref={received} tabIndex={-1}>Request received. Your business is not verified.</p>}
    {status?.status === "requested" && showTestResult
      && <>
        <VerificationTestEvidence key={"evidence:" + tenant + ":" + sessionRef}
          tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
        <VerificationTestResult key={"outcome:" + tenant + ":" + sessionRef}
          tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
      </>}
    {status?.status === "not_requested" && <form className="sq-form" onSubmit={event => void submit(event)}>
      <label className="sq-check">
        <input ref={checkbox} type="checkbox" checked={attested} disabled={busy} onChange={event => setAttested(event.target.checked)}/>
        I confirm that this business’s details are accurate.
      </label>
      <button type="submit" className="sq-primary" disabled={!attested || busy}>{busy ? "Submitting…" : "Request verification"}</button>
    </form>}
  </section>;
}
