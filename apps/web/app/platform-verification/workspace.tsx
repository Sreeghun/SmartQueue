"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import { useSession } from "../session-provider";
import styles from "./workspace.module.css";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const noSubscription = () => () => {};
const endpoint = "/platform/business-verification";
const reasons = {
  details_confirmed: "Details confirmed",
  details_mismatch: "Details did not match",
  insufficient_evidence: "Insufficient evidence",
} as const;
type Reason = keyof typeof reasons;
type Decision = "approved" | "rejected";
type Row = { tenant_id: string; submitted_at: string; business_name: string; business_slug: string; business_category: string };
type Selection = { row: Row; decision: Decision };
type Receipt = { decision: Decision; reason: Reason; decided_at: string };
type State = { phase: "loading" } | { phase: "ready"; rows: Row[] } | { phase: "denied" | "failed" };

function localStack() {
  if (typeof window === "undefined" || !loopback.has(window.location.hostname)) return false;
  try {
    const url = new URL(apiBase || window.location.origin, window.location.origin);
    return (url.protocol === "http:" || url.protocol === "https:")
      && loopback.has(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isRow(value: unknown): value is Row {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.tenant_id === "string"
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.tenant_id)
    && typeof row.business_name === "string" && row.business_name.length > 0 && row.business_name.length <= 160
    && typeof row.business_slug === "string" && row.business_slug.length <= 100
    && typeof row.business_category === "string" && row.business_category.length <= 80
    && typeof row.submitted_at === "string" && Number.isFinite(Date.parse(row.submitted_at));
}

const timestamp = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function VerificationReviewWorkspace() {
  const allowed = useSyncExternalStore(noSubscription, localStack, () => false);
  const { session, checking, unavailable, expireSession, refreshSession } = useSession();
  return <main id="wf-main" className={"sq-shell " + styles.workspace}>
    <header className={styles.heading}>
      <span>WINTERFELL · LOCAL TEST ONLY</span>
      <h1>Business verification review</h1>
      <p>Review synthetic requests only. Decisions here don’t publish badges or change a business’s access.</p>
    </header>
    {!allowed ? <p role="status">The reviewer workspace is available only on the local test stack.</p>
      : checking ? <p role="status">Checking your session…</p>
      : unavailable ? <p role="alert">Could not check your session. <button className="sq-outline" onClick={() => void refreshSession()}>Retry session check</button></p>
      : !session ? <p>Sign in with your test reviewer account on the <Link href="/account">Account page</Link>, then return here.</p>
      : <ReviewQueue key={session.session_id} sessionRef={session.session_id} onExpired={expireSession}/>}
  </main>;
}

function ReviewQueue({ sessionRef, onExpired }: { sessionRef: string; onExpired: (ref: string) => void }) {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [reason, setReason] = useState<Reason | "">("");
  const [evidenceRetry, setEvidenceRetry] = useState(false);
  const [evidenceRevision, setEvidenceRevision] = useState(0);
  const [evidence, setEvidence] = useState<string | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const write = useRef<AbortController | null>(null);
  const confirm = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const retryEvidence = useRef<HTMLButtonElement>(null);
  const decisionReason = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!evidenceRetry || evidence === undefined || evidence === null) return;
    const focus = document.activeElement;
    if (focus === document.body || focus === retryEvidence.current) decisionReason.current?.focus({preventScroll:true});
  }, [evidence, evidenceRetry]);

  useEffect(() => {
    const controller = new AbortController();
    void request<unknown>(apiBase, endpoint + "/pending", { sessionRef, signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data) || data.length > 50 || !data.every(isRow)
          || new Set(data.map(row => row.tenant_id)).size !== data.length) {
        setState({ phase: "failed" });
        return;
      }
      setState({ phase: "ready", rows: data });
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) onExpired(sessionRef);
      else setState({ phase: failure instanceof ApiFailure && [403, 404].includes(failure.status) ? "denied" : "failed" });
    });
    return () => controller.abort();
  }, [onExpired, sessionRef, revision]);

  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => { if (selected) confirm.current?.focus(); }, [selected]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    void request<{ evidence: { registry_reference: string } | null }>(apiBase,
      endpoint + "/requests/" + selected.row.tenant_id + "/evidence", { sessionRef, signal: controller.signal },
    ).then(data => {
      if (controller.signal.aborted) return;
      if (data?.evidence === null) setEvidence("");
      else if (typeof data?.evidence?.registry_reference === "string"
        && /^TEST-[A-Z0-9]{8}$/.test(data.evidence.registry_reference)) {
        setEvidence(data.evidence.registry_reference);
      } else setEvidence(null);
    }).catch((failure: unknown) => {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) onExpired(sessionRef);
      else if (failure instanceof ApiFailure && failure.status === 403) {
        setSelected(null);
        setState({ phase: "denied" });
      } else setEvidence(null);
    });
    return () => controller.abort();
  }, [onExpired, selected, sessionRef, evidenceRevision]);


  function loadAgain() {
    setState({ phase: "loading" });
    setSelected(null);
    setEvidenceRetry(false);
    setReason("");
    setRevision(value => value + 1);
  }

  function choose(row: Row, decision: Decision, source: HTMLButtonElement) {
    trigger.current = source;
    setEvidenceRetry(false);
    setEvidence(undefined);
    setError("");
    setNotice("");
    setReason("");
    setSelected({ row, decision });
  }

  async function submit() {
    if (!selected || !reason || write.current || !localStack()
        || (selected.decision === "approved" && !evidence)
        || (selected.decision === "approved") !== (reason === "details_confirmed")) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    try {
      const result = await request<Receipt>(apiBase, endpoint + "/requests/" + selected.row.tenant_id + "/decision", {
        sessionRef, signal: controller.signal, method: "POST", body: { decision: selected.decision, reason },
      });
      if (controller.signal.aborted) return;
      if (result?.decision !== selected.decision || result.reason !== reason || !Number.isFinite(Date.parse(result.decided_at))) {
        throw new Error("Unrecognized decision receipt");
      }
      setNotice("Test decision recorded for " + selected.row.business_name + ".");
      loadAgain();
      refresh.current?.focus();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiFailure && failure.status === 401) {
        onExpired(sessionRef);
      } else if (failure instanceof ApiFailure && (failure.status === 403 || failure.code === "NOT_FOUND")) {
        setSelected(null);
        setReason("");
        setState({ phase: "denied" });
      } else {
        setError(failure instanceof ApiFailure && failure.code === "EVIDENCE_REQUIRED"
          ? "The owner hasn’t submitted a test registry reference. This request was not approved."
          : failure instanceof ApiFailure && failure.status === 409
          ? "Another reviewer already decided this request. The queue was refreshed."
          : failure instanceof ApiFailure && failure.status === 404
          ? "This request is no longer available. The queue was refreshed."
          : "Could not confirm whether the decision was recorded. Check the refreshed queue before trying again.");
        loadAgain();
        refresh.current?.focus();
      }
    } finally {
      if (write.current === controller) {
        write.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  const choices: Reason[] = selected?.decision === "approved"
    ? ["details_confirmed"] : ["details_mismatch", "insufficient_evidence"];

  return <section aria-labelledby="review-queue-title" className={styles.queue}>
    <div className={styles.toolbar}>
      <h2 id="review-queue-title">Pending requests</h2>
      {state.phase !== "denied" && <button ref={refresh} className="sq-outline" disabled={busy}
        onClick={() => { setNotice(""); setError(""); loadAgain(); }}>Refresh queue</button>}
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="sq-error">{error}</p>}
    {state.phase === "loading" && <p role="status">Checking pending requests…</p>}
    {state.phase === "denied" && <p role="alert">Reviewer access is unavailable for this session.</p>}
    {state.phase === "failed" && <p role="alert">Could not load a reliable queue. Refresh before reviewing.</p>}
    {state.phase === "ready" && (state.rows.length === 0
      ? <div className="sq-empty"><p>No pending requests for this reviewer.</p></div>
      : <ul className={styles.list}>{state.rows.map(row => <li key={row.tenant_id} className="sq-panel">
        <h3>{row.business_name}</h3>
        <p>{row.business_category} · {row.business_slug}</p>
        <p>Submitted <time dateTime={row.submitted_at}>{timestamp.format(new Date(row.submitted_at))} UTC</time></p>
        <div className={styles.actions}>
          <button type="button" className="sq-outline" disabled={busy || selected !== null}
            onClick={event => choose(row, "approved", event.currentTarget)}>Review for approval</button>
          <button type="button" className="sq-outline" disabled={busy || selected !== null}
            onClick={event => choose(row, "rejected", event.currentTarget)}>Review for rejection</button>
        </div>
      </li>)}</ul>)}
    {selected && <section className={styles.confirm} aria-labelledby="decision-confirmation">
      <h3 id="decision-confirmation" tabIndex={-1} ref={confirm}>Confirm test {selected.decision === "approved" ? "approval" : "rejection"}</h3>
      <p>{selected.row.business_name}. This records one final decision in the test queue.</p>
      <p role="status">{evidence === undefined ? "Checking synthetic evidence…"
        : evidence === null ? "Could not confirm the submitted evidence."
        : evidence === "" ? "No synthetic evidence submitted."
        : "Synthetic registry reference: " + evidence}</p>
      {(evidence === null || (evidenceRetry && evidence === undefined))&&<button
        ref={retryEvidence} type="button" className="sq-outline"
        aria-disabled={busy || evidence === undefined} onClick={() => {
          if (busy || evidence !== null) return;
          setEvidenceRetry(true);
          setEvidence(undefined);
          setEvidenceRevision(value => value + 1);
        }}>Retry evidence check</button>}
      <form className="sq-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label>Decision reason
          <select ref={decisionReason} value={reason} disabled={busy} onChange={event => {
            const candidate = choices.find(value => value === event.target.value);
            setReason(candidate ?? "");
          }}>
            <option value="">Choose a reason</option>
            {choices.map(value => <option key={value} value={value}>{reasons[value]}</option>)}
          </select>
        </label>
        <div className={styles.actions}>
          <button type="button" className="sq-outline" disabled={busy} onClick={() => {
            const old = trigger.current;
            setSelected(null);
            setReason("");
            requestAnimationFrame(() => old?.focus());
          }}>Back to queue</button>
          <button type="submit" className="sq-primary" disabled={busy || !reason || (selected.decision === "approved" && !evidence)}>{busy ? "Recording…" : "Record test decision"}</button>
        </div>
      </form>
    </section>}
  </section>;
}
