"use client";
import staffStyles from "./staff-access.module.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Invitation = { id: string; business: string; role: string; expires_at: string };
const roleGuide = {
  receptionist:"Receptionists handle bookings, arrivals and live queues.",
  counter_staff:"Counter operators see only their assigned stations. After they accept, assign a station in Service counters.",
  manager:"Managers manage services and availability. This role does not grant ownership.",
} as const;
type StaffRole=keyof typeof roleGuide;
const staffRoles=Object.keys(roleGuide);
const staffPhonePattern=String.raw`\+[1-9][0-9]{7,14}`;
const invitationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function isFutureExpiry(value: unknown): boolean {
  return typeof value === "string" && Date.parse(value) > Date.now();
}
function isPendingInvitation(value: unknown, tenant: { id: string; name: string }, role?: string): value is Invitation {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && invitationId.test(row.id) &&
    row.tenant_id === tenant.id && row.business === tenant.name && row.status === "pending" &&
    typeof row.role === "string" && staffRoles.includes(row.role) && (!role || row.role === role) &&
    isFutureExpiry(row.expires_at);
}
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
  const [checkingRemoval, setCheckingRemoval] = useState(false);
  const [removalUnconfirmed, setRemovalUnconfirmed] = useState(false);
  const [inviteUnconfirmed, setInviteUnconfirmed] = useState(false);
  const [inviteChannel,setInviteChannel]=useState<"email"|"sms">("email");
  const [inviteRole,setInviteRole]=useState<StaffRole>("receptionist");
  const inviteHelp=useId();
  const invitationCheck = useRef<HTMLButtonElement>(null);
  const needsInviteCheck = useRef(false);
  const inviteOperation = useRef(false);
  const inviteController = useRef<AbortController|null>(null);
  const recoveryButton = useRef<HTMLButtonElement>(null);
  const mutationFocus = useRef<Element|null>(null);
  const needsRemovalCheck = useRef(false);
  const refreshRevision = useRef(0);
  const [approval, setApproval] = useState<Member|null>(null);
  const approvalRequest = useRef<AbortController|null>(null);
  const approvalInput = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const clear = () => {
      if (approvalInput.current) approvalInput.current.value = "";
      if (approvalRequest.current) {
        approvalRequest.current.abort();
        approvalRequest.current = null;
        setBusy(false);
      }
      setApproval(null);
    };
    const hide = () => { if (document.hidden) clear(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", clear);
    return () => {
      live.current = false;
      approvalRequest.current?.abort();
      inviteController.current?.abort();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  useEffect(() => { if (approval) approvalInput.current?.focus(); }, [approval]);
  useEffect(() => {
    if (removalUnconfirmed && (document.activeElement === document.body ||
        document.activeElement === mutationFocus.current)) recoveryButton.current?.focus();
    if (removalUnconfirmed) mutationFocus.current = null;
  }, [removalUnconfirmed]);
  useEffect(() => {
    if (inviteUnconfirmed && (document.activeElement === document.body ||
        document.activeElement === mutationFocus.current)) invitationCheck.current?.focus();
    if (inviteUnconfirmed) mutationFocus.current = null;
  }, [inviteUnconfirmed]);
  const { id: tenantId, name: businessName } = tenant;
  const refresh = useCallback(async (signal?: AbortSignal, verifyInvitations = false) => {
    const revision = ++refreshRevision.current;
    try {
      const opts = { sessionRef: session.session_id, tenant: tenantId, signal };
      const [m, i, h] = await Promise.all([
        request<Member[]>(apiBase, "/staff/members", opts),
        request<Invitation[]>(apiBase, "/staff/invitations", opts),
        request<Audit[]>(apiBase, "/staff/audit", opts),
      ]);
      if (!live.current || signal?.aborted || revision !== refreshRevision.current) return false;
      if (verifyInvitations && (!Array.isArray(i) || i.length > 100 || !i.every(row => isPendingInvitation(row, { id: tenantId, name: businessName })) ||
          new Set(i.map(row => row.id.toLowerCase())).size !== i.length)) {
        throw new Error("Pending invitations could not be verified. Check again.");
      }
      setMembers(m); setInvites(i); setHistory(h); setLoaded(true); setError(""); return true;
    } catch (e) {
      if (!live.current || signal?.aborted || revision !== refreshRevision.current) return false;
      setMembers([]); setInvites([]); setHistory([]); setLoaded(false);
      setError(e instanceof Error ? e.message : "Staff access unavailable.");
      return false;
    }
  }, [session.session_id, tenantId, businessName]);
  useEffect(() => {
    const c = new AbortController(); const timer = setTimeout(() => { if (!needsRemovalCheck.current && !needsInviteCheck.current) void refresh(c.signal); }, 0);
    const poll = setInterval(() => { if (!needsRemovalCheck.current && !needsInviteCheck.current) void refresh(c.signal); }, 30000);
    return () => { clearTimeout(timer); clearInterval(poll); c.abort(); };
  }, [refresh]);
  function requireRemovalCheck() {
    if (!live.current) return;
    refreshRevision.current++;
    needsRemovalCheck.current = true;
    setApproval(null);
    setRemovalUnconfirmed(true);
  }
  async function reviewStaff() {
    if (!removalUnconfirmed || checkingRemoval) return;
    setCheckingRemoval(true);
    if (await refresh()) {
      setNotice("Staff list refreshed. Review the roster and recent audit before deciding what to do next.");
      needsRemovalCheck.current = false;
      setRemovalUnconfirmed(false);
      if (document.activeElement === recoveryButton.current) staffHeading.current?.focus();
    }
    setCheckingRemoval(false);
  }
  const staffHeading = useRef<HTMLHeadingElement>(null);
  function resetInvitationDraft(form:HTMLFormElement){
    form.reset();
    setInviteChannel("email");setInviteRole("receptionist");
  }

  async function createInvitation(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !loaded || approval || removalUnconfirmed || needsInviteCheck.current || inviteOperation.current) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const role = data.get("role");
    const channel = data.get("channel");
    if (typeof role !== "string" || !staffRoles.includes(role) || (channel!=="email"&&channel!=="sms")) return;
    inviteOperation.current = true;
    mutationFocus.current = document.activeElement;
    const controller = new AbortController();
    inviteController.current = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    setBusy(true); setError(""); setNotice("");
    const requireCheck = () => {
      refreshRevision.current++;
      needsInviteCheck.current = true;
      setInvites([]);
      setInviteUnconfirmed(true);
      resetInvitationDraft(form);
    };
    try {
      const receipt = await request<unknown>(apiBase, "/staff/invitations", { method: "POST",
        sessionRef: session.session_id, tenant: tenant.id, signal: controller.signal,
        body: { channel, identifier: data.get("identifier"), role } });
      if (!live.current) return;
      if (controller.signal.aborted || !isPendingInvitation(receipt, tenant, role)) { requireCheck(); return; }
      resetInvitationDraft(form);
      setNotice("Invitation created. The recipient can accept it from Account.");
      if (!await refresh(AbortSignal.timeout(10000), true) && live.current) requireCheck();
    } catch (e) {
      if (!live.current) return;
      if (!(e instanceof ApiFailure) || e.status === 408 || e.status >= 500 ||
          (e.status === 409 && e.code === "INVITATION_EXISTS")) requireCheck();
      else setError(e.message);
    } finally {
      clearTimeout(timer);
      inviteController.current = null;
      inviteOperation.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function checkInvitations() {
    if (!needsInviteCheck.current || inviteOperation.current) return;
    inviteOperation.current = true;
    setBusy(true); setNotice("");
    try {
      if (await refresh(AbortSignal.timeout(10000), true)) {
        needsInviteCheck.current = false;
        if (document.activeElement === invitationCheck.current) staffHeading.current?.focus();
        setInviteUnconfirmed(false);
        setNotice("Pending invitations refreshed. Check the list before creating another invitation. The list does not show recipient identities.");
      }
    } finally {
      inviteOperation.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function change(path: string, body?: unknown, target?: Member) {
    if (busy || !loaded || approval || removalUnconfirmed || inviteUnconfirmed) return false;
    if (target) mutationFocus.current = document.activeElement;
    setBusy(true); setError(""); setNotice("");
    try {
      const receipt = await request<{status?:string}>(apiBase, path, { sessionRef: session.session_id, tenant: tenant.id, method: "POST", body });
      if (target && receipt?.status !== "inactive") { requireRemovalCheck(); return false; }
      await refresh(); setNotice("Access change saved."); return true;
    } catch (e) {
      if (target && live.current && !document.hidden && e instanceof ApiFailure &&
          e.status === 403 && e.code === "STAFF_STEP_UP_REQUIRED") {
        setApproval(target);
        return false;
      }
      if (target && (!(e instanceof ApiFailure) || e.status === 408 || e.status >= 500)) { requireRemovalCheck(); return false; }
      setError(e instanceof Error ? e.message : "Access change failed."); return false;
    }
    finally { setBusy(false); }
  }
  async function approveRevocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!approval || !loaded || busy || removalUnconfirmed || approvalRequest.current || !approvalInput.current) return;
    const code = approvalInput.current.value;
    approvalInput.current.value = "";
    if (!/^[0-9]{6}$/.test(code)) { setError("Enter a fresh six-digit authenticator code."); return; }
    const target = approval.user_id;
    const controller = new AbortController();
    approvalRequest.current = controller;
    const options = { sessionRef: session.session_id, tenant: tenant.id, method: "POST", signal: controller.signal };
    const path = "/staff/members/" + encodeURIComponent(target);
    let sendingRemoval = false;
    mutationFocus.current = document.activeElement;
    setBusy(true); setError(""); setNotice("");
    try {
      const proof = await request<{grant: string; expires_at: string}>(apiBase, path + "/revoke-step-up",
        {...options, body: {code}});
      if (controller.signal.aborted) return;
      if (!/^[A-Za-z0-9_-]{43}$/.test(proof?.grant ?? "") || !isFutureExpiry(proof?.expires_at)) {
        setError("The approval was invalid or expired. Enter a fresh code.");
        return;
      }
      sendingRemoval = true;
      const receipt = await request<{status?:string}>(apiBase, path + "/revoke", {...options, staffApproval: proof.grant});
      if (controller.signal.aborted) return;
      if (receipt?.status !== "inactive") { requireRemovalCheck(); return; }
      setApproval(null);
      await refresh(controller.signal);
      if (!controller.signal.aborted) setNotice("Staff access removed.");
    } catch (e) {
      if (controller.signal.aborted) return;
      if (sendingRemoval) {
        requireRemovalCheck();
      } else if (e instanceof ApiFailure && e.status === 401) {
        setApproval(null); setError("Your session ended. Sign in again before removing staff.");
      } else {
        setError(e instanceof ApiFailure && e.status === 403
          ? "Approval was denied. Check the authenticator or wait before trying a fresh code."
          : "Authenticator approval is unavailable. No removal was submitted.");
      }
    } finally {
      if (approvalRequest.current === controller) { approvalRequest.current = null; setBusy(false); }
    }
  }
  const invitePaused=busy||!loaded||removalUnconfirmed||inviteUnconfirmed||Boolean(approval);
  return <section className="sq-section" id="staff-access"><div className={`sq-section-head ${staffStyles.heading}`}><div><p className="sq-kicker">People / permissions</p><h2 tabIndex={-1} ref={staffHeading}>Staff access</h2></div><button className="sq-outline" disabled={busy||removalUnconfirmed||inviteUnconfirmed} onClick={() => void refresh()}>Refresh staff</button></div>
    {removalUnconfirmed&&<section className="sq-panel" aria-label="Removal outcome check">
      <p role="alert">Removal could not be confirmed. Refresh the staff list to review access. WINTERFELL will not submit another removal.</p>
      <button type="button" ref={recoveryButton} className="sq-outline" aria-disabled={checkingRemoval}
        onClick={()=>void reviewStaff()}>{checkingRemoval?"Refreshing staff…":"Check staff access"}</button>
    </section>}
    {inviteUnconfirmed&&<section className="sq-panel" aria-label="Invitation outcome check">
      <p role="alert">The invitation list could not be verified. Check pending invitations before creating another. WINTERFELL will not resubmit the invitation.</p>
      <button type="button" ref={invitationCheck} className="sq-outline" aria-disabled={busy}
        onClick={()=>void checkInvitations()}>{busy?"Checking invitations…":"Check pending invitations"}</button>
    </section>}
    <div className="sq-ops-grid"><section className="sq-panel"><h3>Invite verified staff</h3><p>Invitations expire after seven days. The recipient must sign in with the exact invited email or phone and accept from Account. No external message is sent.</p>
      <form className={`sq-form ${staffStyles.inviteForm}`} onSubmit={createInvitation}>
        <label>Identity channel<select name="channel" value={inviteChannel} disabled={invitePaused} aria-describedby={inviteHelp+"-channel"}
          onChange={event=>setInviteChannel(event.target.value==="sms"?"sms":"email")}>
          <option value="email">Email</option><option value="sms">Phone</option>
        </select></label>
        <small id={inviteHelp+"-channel"}>Changing the channel clears the identity field.</small>
        <label>Staff identity<input key={inviteChannel} name="identifier" required maxLength={254}
          inputMode={inviteChannel==="sms"?"tel":"email"} pattern={inviteChannel==="sms"?staffPhonePattern:undefined}
          placeholder={inviteChannel==="sms"?"+12025550123":"name@example.com"} autoComplete="off"
          aria-describedby={inviteHelp+"-identity"} disabled={invitePaused}/></label>
        <small id={inviteHelp+"-identity"}>{inviteChannel==="sms"
          ?"Enter the exact phone number used to sign in, including + and the country code, with no spaces or dashes."
          :"Enter the exact email address the staff member will use to sign in."}</small>
        <label>Staff role<select name="role" value={inviteRole} disabled={invitePaused} aria-describedby={inviteHelp+"-role"}
          onChange={event=>{if(Object.hasOwn(roleGuide,event.target.value))setInviteRole(event.target.value as StaffRole);}}>
          <option value="receptionist">Receptionist</option><option value="counter_staff">Counter operator</option><option value="manager">Manager</option>
        </select></label>
        <p id={inviteHelp+"-role"}>{roleGuide[inviteRole]}</p>
        <button className="sq-primary" disabled={invitePaused}>Create invitation</button>
      </form>
      <p>Ownership cannot be delegated here.</p>
    </section><section className="sq-panel"><h3>Active staff</h3><div className="sq-list">{members.map(m => <article key={m.user_id}><div><strong>{m.role} {m.user_id===session.user_id?"· You":""}</strong><p>Member {m.user_id.slice(0,8)}</p></div>{m.role!=="owner"&&<button className="sq-outline" disabled={busy||!loaded||removalUnconfirmed||inviteUnconfirmed||Boolean(approval)} onClick={()=>{if(window.confirm("Remove "+m.role+" "+m.user_id.slice(0,8)+" from "+tenant.name+"?"))void change("/staff/members/"+encodeURIComponent(m.user_id)+"/revoke",undefined,m);}}>Revoke access</button>}</article>)}</div>
      {approval&&<form className="sq-panel sq-form" aria-label="Approve staff removal" onSubmit={approveRevocation}>
        <h4>Confirm staff removal with your authenticator</h4>
        <p>{tenant.name} / {approval.role} / Member {approval.user_id.slice(0,8)}</p>
        <label>Authenticator code<input ref={approvalInput} type="password" inputMode="numeric"
          pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required disabled={busy}/></label>
        <button className="sq-primary" disabled={busy}>{busy?"Verifying.":"Verify and remove staff access"}</button>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>{
          if(approvalInput.current) approvalInput.current.value="";
          setApproval(null); setError("");
        }}>Cancel removal</button>
      </form>}
      <h3>Pending invitations</h3><div className="sq-list">{invites.map(i=><article key={i.id}><div><strong>{i.role}</strong><p>Ref {i.id.slice(0,8)} · Expires {formatTime(i.expires_at,tenant.timezone)}</p></div><button className="sq-outline" disabled={busy||!loaded||removalUnconfirmed||inviteUnconfirmed} onClick={()=>{if(window.confirm("Revoke this invitation?"))void change(`/staff/invitations/${i.id}/revoke`);}}>Revoke</button></article>)}</div>{loaded&&!inviteUnconfirmed&&!invites.length&&<p>No pending invitations.</p>}
    </section></div><details className="sq-panel wf-config-card"><summary>Recent access and schedule audit</summary><div className="sq-list">{history.map(h=><article key={h.id}><div><strong>{h.action.replaceAll("_"," ")}</strong><p>{formatTime(h.created_at,tenant.timezone)} · Actor {h.actor_id.slice(0,8)} · Ref {h.subject_id.slice(0,8)}</p></div></article>)}</div><small>Most recent 100 events; no raw identity information is displayed.</small></details>
    {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}

function readAccountInvitations(payload:unknown):Invitation[]{
  if(!Array.isArray(payload)||payload.length>100)throw new Error("Unreadable invitations");
  const ids=new Set<string>();
  const pending:Invitation[]=[];
  const now=Date.now();
  for(const raw of payload as unknown[]){
    if(!raw||typeof raw!=="object")throw new Error("Unreadable invitation");
    const {id,business,role,expires_at,status}=raw as Record<string,unknown>;
    if(typeof id!=="string"||!invitationId.test(id)||ids.has(id.toLowerCase())||
      typeof business!=="string"||!business.trim()||Array.from(business).length>160||
      typeof role!=="string"||!staffRoles.includes(role)||status!=="pending"||
      typeof expires_at!=="string"||!Number.isFinite(Date.parse(expires_at)))throw new Error("Unreadable invitation");
    ids.add(id.toLowerCase());
    if(Date.parse(expires_at)>now)pending.push({id,business,role,expires_at});
  }
  return pending;
}

export function MyInvitations({ session, onAccepted }: { session: Session; onAccepted: () => void }) {
  const [items,setItems]=useState<Invitation[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [checking,setChecking]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const reading=useRef<AbortController|null>(null);
  const checkButton=useRef<HTMLButtonElement>(null);
  const title=useId();

  const refresh=useCallback(async()=>{
    if(reading.current)return;
    const controller=new AbortController();
    reading.current=controller;
    setItems([]);setLoaded(false);setError("");setChecking(true);
    const timer=setTimeout(()=>{
      if(reading.current!==controller)return;
      reading.current=null;
      controller.abort();
      setChecking(false);
      setError("The invitation check took too long. Refresh invitations to try again.");
    },10_000);
    try{
      const data=await request<unknown>(apiBase,"/account/invitations",{sessionRef:session.session_id,signal:controller.signal});
      if(!controller.signal.aborted){setItems(readAccountInvitations(data));setLoaded(true);}
    }catch{
      if(!controller.signal.aborted)setError("Business invitations could not be loaded. Try refreshing.");
    }finally{
      clearTimeout(timer);
      if(reading.current===controller){reading.current=null;setChecking(false);}
    }
  },[session.session_id]);
  useEffect(()=>{
    const timer=setTimeout(()=>void refresh(),0);
    return()=>{clearTimeout(timer);reading.current?.abort();reading.current=null;};
  },[refresh]);

  return <section className="sq-panel" aria-labelledby={title}>
    <h2 id={title}>Business invitations</h2>
    <button ref={checkButton} type="button" className="sq-outline" style={{minHeight:44}} aria-disabled={busy||checking}
      onClick={()=>{if(!busy&&!checking)void refresh();}}>Refresh invitations</button>
    {checking&&<p role="status">Checking business invitations…</p>}
    {loaded&&!items.length&&<p>No pending invitations for this verified identity.</p>}
    <div className="sq-list">{items.map(i=><article key={i.id}><div><strong>{i.business}</strong><p>{i.role} · Expires {formatTime(i.expires_at)}</p></div>
      <button type="button" className="sq-primary" disabled={busy||checking||!loaded} onClick={async event=>{
        if(!loaded||checking||busy||reading.current)return;
        if(!isFutureExpiry(i.expires_at)){setError("This invitation expired. Refresh invitations to check again.");return;}
        if(!window.confirm(`Accept ${i.role} access to ${i.business}?`))return;
        if(document.activeElement===event.currentTarget)checkButton.current?.focus();
        setBusy(true);setNotice("");setError("");
        try{
          await request(apiBase,`/account/invitations/${i.id}/accept`,{sessionRef:session.session_id,method:"POST"});
          setNotice("Invitation accepted.");
          await refresh();onAccepted();
        }catch(e){setError(e instanceof Error?e.message:"Invitation acceptance failed.");}
        finally{setBusy(false);}
      }}>Accept</button></article>)}</div>
    {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>;
}
