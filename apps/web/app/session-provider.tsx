"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { apiBase, ApiFailure, request } from "../lib/schedule-api";
import type { Session } from "../lib/schedule-api";

type SessionContextValue = {
  session: Session | null;
  epoch: number;
  checking: boolean;
  unavailable: boolean;
  logoutPending: boolean;
  setSession: (session: Session) => void;
  refreshSession: () => Promise<void>;
  signOut: (reference: string) => void;
  expireSession: (reference: string) => void;
};
const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, updateSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const [warning, setWarning] = useState("");
  const [epoch, setEpoch] = useState(0);
  const current = useRef<Session | null>(null);
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const pendingLogout = useRef<string | null>(null);
  const refreshInFlight = useRef(false);
  const update = useCallback((next: Session | null) => {
    const changed = current.current?.session_id !== next?.session_id;
    current.current = next;
    updateSession(old => old && next && old.session_id === next.session_id && old.expires_at === next.expires_at
      && old.can_use_operations === next.can_use_operations && old.can_use_queue === next.can_use_queue ? old : next);
    if (changed) setEpoch(n => n + 1);
  }, []);
  const refresh = useCallback(async () => {
    if (pendingLogout.current || refreshInFlight.current) return;
    refreshInFlight.current = true;
    const revision = generation.current;
    try {
      const next = await request<Session>(apiBase, "/auth/web/session");
      if (revision !== generation.current) return;
      update(next);
      setUnavailable(false);
      setWarning("");
    } catch (error) {
      if (revision !== generation.current) return;
      update(null);
      const missing = error instanceof ApiFailure && error.status === 401;
      setUnavailable(!missing);
      setWarning(missing ? "" : "Secure session check unavailable. Retry when connected; do not request another OTP.");
    } finally {
      refreshInFlight.current = false;
      if (revision === generation.current) setChecking(false);
    }
  }, [update]);
  const setSession = useCallback((next: Session) => {
    generation.current++;
    pendingLogout.current = null;
    setLogoutPending(false);
    setChecking(false);
    setUnavailable(false);
    setWarning("");
    update(next);
    channel.current?.postMessage("session-changed");
  }, [update]);
  const expireSession = useCallback((reference: string) => {
    if (current.current?.session_id !== reference) return;
    generation.current++;
    update(null);
    setChecking(false);
  }, [update]);
  const signOut = useCallback((reference: string) => {
    if (pendingLogout.current && pendingLogout.current !== reference) return;
    generation.current++;
    pendingLogout.current = reference;
    setLogoutPending(true);
    setChecking(false);
    update(null);
    setWarning("Signing out securely…");
    void request(apiBase, "/auth/web/logout", { method: "POST", sessionRef: reference }).then(() => {
      pendingLogout.current = null;
      setLogoutPending(false);
      setWarning("");
      channel.current?.postMessage("session-changed");
    }).catch((error: unknown) => {
      if (error instanceof ApiFailure && error.status === 409) {
        pendingLogout.current = null;
        setLogoutPending(false);
        setUnavailable(true);
        setWarning("Another tab changed the browser session. Review the current session before continuing.");
        return;
      }
      setWarning("Server sign out could not be confirmed. Retry before leaving this browser; the cookie may still be valid.");
    });
  }, [update]);
  useEffect(() => {
    // Only send a change signal, never identity or credentials, to other tabs.
    const sync = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("winterfell-session");
    channel.current = sync;
    const recheck = () => { void refresh(); };
    if (sync) sync.onmessage = recheck;
    const timer = window.setTimeout(recheck, 0);
    const interval = window.setInterval(() => { if (current.current) recheck(); }, 60_000);
    window.addEventListener("focus", recheck);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", recheck);
      sync?.close();
      channel.current = null;
    };
  }, [refresh]);
  useEffect(() => {
    if (!session) return;
    const expiry = Date.parse(session.expires_at);
    const remaining = Number.isFinite(expiry) ? Math.max(0, expiry - Date.now()) : 0;
    const timer = window.setTimeout(() => expireSession(session.session_id), Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [session, expireSession]);
  const value = useMemo(() => ({ session, epoch, checking, unavailable, logoutPending, setSession, refreshSession: refresh, expireSession, signOut }),
    [session, epoch, checking, unavailable, logoutPending, setSession, refresh, expireSession, signOut]);
  return <SessionContext.Provider value={value}>
    {warning && <div role="status" className="wf-session-warning">{warning} {logoutPending
      ? <button className="sq-outline" onClick={() => { if (pendingLogout.current) signOut(pendingLogout.current); }}>Retry sign out</button>
      : <button className="sq-outline" onClick={() => void refresh()}>Retry session check</button>}</div>}
    {children}
  </SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("SessionProvider is required");
  return value;
}
