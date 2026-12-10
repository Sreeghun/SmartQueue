"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiBase, ApiFailure, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import { SignIn } from "../book/auth";
import { useSession } from "../session-provider";
import { MyInvitations } from "../operations/staff";
import { SavedBusinesses } from "../book/profile";
import { DependentProfiles } from "./dependent-profiles";
import styles from "./account.module.css";

type SessionItem = { session_id: string; created_at: string; expires_at: string; current: boolean };
export default function AccountPage() {
  const { session, checking, unavailable, logoutPending, setSession, signOut } = useSession();
  return <div className={"sq-shell "+styles.shell} data-theme="dark">
    <header className={"sq-nav "+styles.nav}>
      <Link className="sq-brand" href="/book">WINTERFELL</Link>
      <nav aria-label="Account navigation"><Link href="/book">Customer view</Link></nav>
      {session && <button className="sq-outline" onClick={() => signOut(session.session_id)}>Sign out</button>}
    </header>
    <main id="wf-main" tabIndex={-1} className={"sq-main "+styles.main}>
      <section className="sq-section" aria-labelledby="account-title">
        <div className={styles.intro}>
          <p className="sq-kicker">Your account</p>
          <h1 id="account-title">Identity &amp; access</h1>
          <p>Manage your sign-in, saved businesses and booking profiles.</p>
        </div>
        {checking || unavailable || logoutPending ? <p className={styles.status} role="status">Secure session check in progress or unavailable. Review the session notice above.</p>
          : session ? <AccountWorkspace key={session.session_id} session={session}/> : <div className="sq-auth"><SignIn onSession={setSession}/></div>}
      </section>
    </main>
  </div>;
}

function AccountWorkspace({ session }: { session: Session }) {
  const { expireSession, refreshSession } = useSession();
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [applications, setApplications] = useState<Tenant[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const options = { sessionRef: session.session_id, signal };
      const [devices, tenants] = await Promise.all([request<SessionItem[]>(apiBase, "/auth/web/sessions", options), request<{items:Tenant[]}>(apiBase, "/tenants?limit=100", options)]);
      if (signal?.aborted) return;
      setSessions(devices);
      setApplications(tenants.items.filter(t => t.status === "pending"));
      setLoaded(true);
      setError("");
    } catch (e) {
      if (signal?.aborted) return;
      setLoaded(false); setSessions([]); setApplications([]);
      setError(e instanceof Error ? e.message : "Account details unavailable.");
      if (e instanceof ApiFailure && e.status === 401) expireSession(session.session_id);
    }
  }, [session.session_id, expireSession]);
  useEffect(() => { const c = new AbortController(); const timer = window.setTimeout(() => { void refresh(c.signal); }, 0); return () => { window.clearTimeout(timer); c.abort(); }; }, [refresh]);
  async function revoke(item: SessionItem) {
    if (busy || item.current || !window.confirm("Revoke this session? That device will need to sign in again.")) return;
    setBusy(true); setNotice(""); setError("");
    try { await request(apiBase, `/auth/web/sessions/${encodeURIComponent(item.session_id)}/revoke`, { method: "POST", sessionRef: session.session_id }); setNotice("Session revoked."); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not revoke session."); if (e instanceof ApiFailure && e.status === 401) expireSession(session.session_id); }
    finally { setBusy(false); }
  }
  return <div className="sq-ops-grid"><section className="sq-panel"><h2>Active sessions</h2><p>Up to 50 most recent active sessions. Device labels are not collected yet.</p><button className="sq-outline" disabled={busy} onClick={() => void refresh()}>Refresh sessions</button>
    {loaded ? <div className="sq-list">{sessions.map(item => <article key={item.session_id}><div><strong>{item.current ? "Current browser" : "Other session"}</strong><p>Started {formatTime(item.created_at)}</p><p>Expires {formatTime(item.expires_at)}</p></div>{!item.current && <button className="sq-outline" disabled={busy} onClick={() => void revoke(item)}>Revoke</button>}</article>)}</div> : <p role="status">Account session details not loaded.</p>}</section>
    <section className="sq-panel"><h2>Apply for a business workspace</h2><p>Submitting a business application does not grant staff access. A separate approved verification process is required.</p>
      {applications.map(t => <p key={t.id}><strong>{t.name}</strong> · Pending verification</p>)}
      <form className="sq-form" onSubmit={async e => {
        e.preventDefault(); if (busy) return;
        const form = e.currentTarget; const d = new FormData(form); setBusy(true); setError(""); setNotice("");
        try { await request(apiBase, "/business-applications", { method: "POST", sessionRef: session.session_id, body: { name: d.get("name"), slug: d.get("slug"), category: d.get("category"), timezone: d.get("timezone") } }); form.reset(); setNotice("Application submitted. Business access remains unavailable until approval."); await refresh(); }
        catch (e) { setError(e instanceof Error ? e.message : "Application failed."); if (e instanceof ApiFailure && e.status === 401) expireSession(session.session_id); }
        finally { setBusy(false); }
      }}><label>Business name<input name="name" required maxLength={160}/></label><label>Business identifier<input name="slug" required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-business"/></label><label>Category<select name="category"><option value="healthcare">Healthcare</option><option value="salon">Salon</option><option value="spa">Spa</option><option value="diagnostics">Diagnostics</option><option value="bank">Bank</option><option value="other">Other</option></select></label><label>Business timezone<input name="timezone" defaultValue="Asia/Kolkata" required maxLength={128}/></label><button className="sq-primary" disabled={busy}>Submit business application</button></form>
      <small>Platform approval and credential review are pending implementation. Existing verified/demo business access is preserved.</small></section>
    <MyInvitations session={session} onAccepted={()=>void refreshSession()}/><SavedBusinesses session={session}/><DependentProfiles sessionRef={session.session_id} onExpired={()=>expireSession(session.session_id)}/>
    {error && <p role="alert" className="sq-error">{error}</p>}{notice && <p role="status" className="sq-notice">{notice}</p>}</div>;
}
