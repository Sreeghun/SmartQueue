"use client";
import { useCallback, useEffect, useState } from "react";
import { apiBase, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Invitation = { id: string; business: string; role: string; expires_at: string };
type Member = { user_id: string; role: string; status: string };
type Audit = { id: string; actor_id: string; action: string; subject_id: string; created_at: string };

export function StaffStudio({ session, tenant }: { session: Session; tenant: Tenant }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [history, setHistory] = useState<Audit[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const opts = { sessionRef: session.session_id, tenant: tenant.id, signal };
      const [m, i, h] = await Promise.all([
        request<Member[]>(apiBase, "/staff/members", opts),
        request<Invitation[]>(apiBase, "/staff/invitations", opts),
        request<Audit[]>(apiBase, "/staff/audit", opts),
      ]);
      if (signal?.aborted) return;
      setMembers(m); setInvites(i); setHistory(h); setLoaded(true); setError("");
    } catch (e) {
      if (signal?.aborted) return;
      setMembers([]); setInvites([]); setHistory([]); setLoaded(false);
      setError(e instanceof Error ? e.message : "Staff access unavailable.");
    }
  }, [session.session_id, tenant.id]);
  useEffect(() => {
    const c = new AbortController(); const timer = setTimeout(() => void refresh(c.signal), 0);
    const poll = setInterval(() => void refresh(c.signal), 30000);
    return () => { clearTimeout(timer); clearInterval(poll); c.abort(); };
  }, [refresh]);
  async function change(path: string, body?: unknown) {
    if (busy || !loaded) return false;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(apiBase, path, { sessionRef: session.session_id, tenant: tenant.id, method: "POST", body });
      await refresh(); setNotice("Access change saved."); return true;
    } catch (e) { setError(e instanceof Error ? e.message : "Access change failed."); return false; }
    finally { setBusy(false); }
  }
  return <section className="sq-section" id="staff-access"><div className="sq-section-head"><div><p className="sq-kicker">People / permissions</p><h2>Staff access</h2></div><button className="sq-outline" disabled={busy} onClick={() => void refresh()}>Refresh staff</button></div>
    <div className="sq-ops-grid"><section className="sq-panel"><h3>Invite verified staff</h3><p>Invitations expire after seven days. The recipient must sign in with the exact invited email or phone and accept from Account. No external message is sent.</p>
      <form className="sq-form" onSubmit={async e => { e.preventDefault(); const form=e.currentTarget; const data=new FormData(form); if(await change("/staff/invitations", { channel:data.get("channel"), identifier:data.get("identifier"), role:data.get("role") })) form.reset(); }}>
        <label>Identity channel<select name="channel"><option value="email">Email</option><option value="sms">Phone</option></select></label>
        <label>Staff identity<input name="identifier" required maxLength={254} placeholder="Email or +91…" autoComplete="off"/></label>
        <label>Staff role<select name="role"><option value="receptionist">Receptionist</option><option value="counter_staff">Counter operator</option><option value="manager">Manager</option></select></label>
        <button className="sq-primary" disabled={busy || !loaded}>Create invitation</button>
      </form>
      <p>Managers manage availability and services. Receptionists handle queues and bookings. Counter operators only see their assigned stations and must be assigned separately. Ownership cannot be delegated here.</p>
    </section><section className="sq-panel"><h3>Active staff</h3><div className="sq-list">{members.map(m => <article key={m.user_id}><div><strong>{m.role} {m.user_id===session.user_id?"· You":""}</strong><p>Member {m.user_id.slice(0,8)}</p></div>{m.role!=="owner"&&<button className="sq-outline" disabled={busy||!loaded} onClick={()=>{if(window.confirm("Remove this member's access to this business?"))void change(`/staff/members/${m.user_id}/revoke`);}}>Revoke access</button>}</article>)}</div>
      <h3>Pending invitations</h3><div className="sq-list">{invites.map(i=><article key={i.id}><div><strong>{i.role}</strong><p>Ref {i.id.slice(0,8)} · Expires {formatTime(i.expires_at,tenant.timezone)}</p></div><button className="sq-outline" disabled={busy||!loaded} onClick={()=>{if(window.confirm("Revoke this invitation?"))void change(`/staff/invitations/${i.id}/revoke`);}}>Revoke</button></article>)}</div>{loaded&&!invites.length&&<p>No pending invitations.</p>}
    </section></div><details className="sq-panel wf-config-card"><summary>Recent access and schedule audit</summary><div className="sq-list">{history.map(h=><article key={h.id}><div><strong>{h.action.replaceAll("_"," ")}</strong><p>{formatTime(h.created_at,tenant.timezone)} · Actor {h.actor_id.slice(0,8)} · Ref {h.subject_id.slice(0,8)}</p></div></article>)}</div><small>Most recent 100 events; no raw identity information is displayed.</small></details>
    {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}

export function MyInvitations({ session, onAccepted }: { session: Session; onAccepted: () => void }) {
  const [items,setItems]=useState<Invitation[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    try{const data=await request<Invitation[]>(apiBase,"/account/invitations",{sessionRef:session.session_id,signal});if(!signal?.aborted){setItems(data);setLoaded(true);setError("");}}
    catch(e){if(!signal?.aborted){setItems([]);setLoaded(false);setError(e instanceof Error?e.message:"Invitations unavailable.");}}
  },[session.session_id]);
  useEffect(()=>{const c=new AbortController();const timer=setTimeout(()=>void refresh(c.signal),0);return()=>{clearTimeout(timer);c.abort();};},[refresh]);
  return <section className="sq-panel"><h2>Business invitations</h2><button className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh invitations</button>
    {loaded&&!items.length&&<p>No pending invitations for this verified identity.</p>}
    <div className="sq-list">{items.map(i=><article key={i.id}><div><strong>{i.business}</strong><p>{i.role} · Expires {formatTime(i.expires_at)}</p></div><button className="sq-primary" disabled={busy||!loaded} onClick={async()=>{if(!window.confirm(`Accept ${i.role} access to ${i.business}?`))return;setBusy(true);setNotice("");setError("");try{await request(apiBase,`/account/invitations/${i.id}/accept`,{sessionRef:session.session_id,method:"POST"});setNotice("Invitation accepted.");await refresh();onAccepted();}catch(e){setError(e instanceof Error?e.message:"Invitation acceptance failed.");}finally{setBusy(false);}}}>Accept</button></article>)}</div>
    {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}
