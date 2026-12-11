"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, formatTime, request } from "../../lib/schedule-api";
import styles from "./account.module.css";

type Row = { session_id: string; current: boolean; created_at: string; expires_at: string };
type Snapshot = { rows: Row[]; expiry: number };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function sessionSnapshot(value: unknown, sessionRef: string): Snapshot {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw new Error("Invalid session list");
  const ids = new Set<string>();
  let foundCurrent = false;
  let expiry = Infinity;
  const now = Date.now();
  const rows = value.map((item: unknown): Row => {
    if (!item || typeof item !== "object") throw new Error("Invalid session");
    const { session_id, current, created_at, expires_at } = item as Partial<Row>;
    if (typeof session_id !== "string" || !uuid.test(session_id) || ids.has(session_id.toLowerCase()) ||
        typeof current !== "boolean" || current !== (session_id.toLowerCase() === sessionRef.toLowerCase()) ||
        typeof created_at !== "string" || typeof expires_at !== "string") throw new Error("Invalid session");
    const start = Date.parse(created_at);
    const end = Date.parse(expires_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= Math.max(now, start)) throw new Error("Invalid session time");
    ids.add(session_id.toLowerCase());
    foundCurrent ||= current;
    expiry = Math.min(expiry, end);
    return { session_id, current, created_at, expires_at };
  });
  if (!foundCurrent) throw new Error("Current session not verified");
  return { rows, expiry };
}

export function ActiveSessions({ sessionRef, onExpired }: { sessionRef: string; onExpired: (id: string) => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [review, setReview] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const restore = useRef(false);

  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);

  useEffect(() => {
    if (!snapshot) return;
    const { expiry } = snapshot;
    let timer: number;
    function check() {
      const remaining = expiry - Date.now();
      if (remaining > 0) { timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647)); return; }
      if (panel.current?.contains(document.activeElement)) refresh.current?.focus();
      setSnapshot(null); setReview(null); setNotice("");
      setError("This session list expired. Check again before signing out another session.");
    }
    timer = window.setTimeout(check, Math.min(Math.max(0, expiry - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [snapshot]);

  useEffect(() => {
    function cancelReview() {
      if (panel.current?.contains(document.activeElement)) restore.current = true;
      setReview(null);
    }
    function visibility() { if (document.visibilityState !== "visible") cancelReview(); else if (restore.current) {
      restore.current = false;
      if (document.activeElement === document.body) refresh.current?.focus();
    } }
    window.addEventListener("pagehide", cancelReview);
    document.addEventListener("visibilitychange", visibility);
    return () => { window.removeEventListener("pagehide", cancelReview); document.removeEventListener("visibilitychange", visibility); };
  }, []);

  useLayoutEffect(() => {
    if (review) keep.current?.focus();
  }, [review]);

  async function run(target?: Row) {
    if (pending.current || document.visibilityState !== "visible") return;
    if (target && (!snapshot || snapshot.expiry <= Date.now() || target.current || review !== target || !snapshot.rows.includes(target))) {
      refresh.current?.focus();
      setReview(null); setSnapshot(null);
      setError("This session list expired. Check again before signing out another session.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    if (target) refresh.current?.focus();
    setBusy(true); setReview(null); setSnapshot(null); setNotice(""); setError("");
    let revoked = false;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const options = { sessionRef, signal: controller.signal };
      if (target) {
        const receipt = await request<{ status?: unknown } | null>(apiBase, `/auth/web/sessions/${target.session_id}/revoke`, { ...options, method: "POST" });
        if (receipt?.status !== "revoked") throw new Error("Unconfirmed revocation");
        revoked = true;
      }
      const result = sessionSnapshot(await request<unknown>(apiBase, "/auth/web/sessions", options), sessionRef);
      if (pending.current !== controller || controller.signal.aborted) return;
      if (target && result.rows.some(row => row.session_id.toLowerCase() === target.session_id.toLowerCase())) {
        revoked = false;
        throw new Error("Session is still listed");
      }
      setSnapshot(result);
      if (target) setNotice("Other session signed out.");
    } catch (cause) {
      if (pending.current !== controller) return;
      if (cause instanceof ApiFailure && cause.status === 401) { onExpired(sessionRef); return; }
      setError(revoked ? "The sign-out was confirmed, but the list is unavailable. Check active sessions again."
        : target ? "Sign-out not confirmed. Check active sessions before trying again."
        : "Active sessions unavailable. Check again.");
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }

  function cancel() {
    setReview(null);
    // The origin control stays mounted until the reviewed list is cleared.
    returnTo.current?.focus();
  }

  return <section ref={panel} className={`sq-panel ${styles.activeSessions}`} aria-labelledby="active-sessions-title"
    onKeyDown={event => { if (event.key === "Escape" && review) { event.preventDefault(); cancel(); } }}>
    <h2 id="active-sessions-title">Active sessions</h2>
    <p>Review your sign-ins and sign out another session without leaving this one.</p>
    <button ref={refresh} type="button" className="sq-outline" aria-disabled={busy} onClick={() => void run()}>
      {busy ? "Checking sessions…" : error ? "Check active sessions again" : snapshot ? "Refresh sessions" : "Review active sessions"}
    </button>
    {busy && <p role="status">Checking active sessions.</p>}
    {error && <p role="alert" className="sq-error">{error}</p>}
    {notice && <p role="status" className="sq-notice">{notice}</p>}
    {!snapshot && !busy && !error && <p>No session details shown until you check.</p>}
    {snapshot?.rows.length === 1 && <p>This browser is your only active session.</p>}
    {snapshot && <div className="sq-list">{snapshot.rows.map(row => <article key={row.session_id}>
      <div><strong>{row.current ? "Current browser" : "Other session"}</strong>
        <p>Started {formatTime(row.created_at)}</p><p>Expires {formatTime(row.expires_at)}</p></div>
      {!row.current && <button type="button" className="sq-outline" aria-expanded={review === row} onClick={event => {
        if (pending.current || snapshot.expiry <= Date.now()) return;
        returnTo.current = event.currentTarget; setReview(row);
      }}>Review sign-out</button>}
      {review === row && <div className={styles.sessionReview}>
        <p>Only this other session will be signed out.</p>
        <div className="sq-actions">
          <button ref={keep} type="button" className="sq-outline" onClick={cancel}>Keep session</button>
          <button type="button" className="sq-outline" onClick={() => void run(row)}>Confirm sign-out</button>
        </div>
      </div>}
    </article>)}</div>}
  </section>;
}
