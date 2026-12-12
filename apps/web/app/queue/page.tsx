"use client";

import styles from "./queue-filters.module.css";
import { Activity, ArrowUpRight, CalendarDays, CheckCircle2, Clock3, Layers3, Moon, RefreshCw, Sun, Ticket, Users } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, formatTime, localDate, request, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Session, Tenant } from "../../lib/schedule-api";
import { useSession } from "../session-provider";
import { WorkspaceGate } from "../workspace-gate";
import { SignIn } from "../book/auth";
import { WalkInIntake } from "./walk-in";
import { LiveQueueSessions } from "./sessions";
import { QueueFairnessMonitor } from "./fairness-monitor";
import { CounterWorkspace } from "./counter-workspace";
import "../operations/workspace-editorial.css";

const roles = new Set(["owner", "manager", "receptionist", "counter_staff"]);
const active = new Set(["confirmed", "checked_in", "serving"]);
type QueueDay = "today" | "tomorrow" | "upcoming" | "date";

function startBlocker(booking:Booking,updatedAt:number|null,pending:boolean,stale:boolean):string {
  if(stale)return "Refresh the queue before starting service.";
  if(pending)return "Wait for the current queue action to finish.";
  if(booking.call_held)return "This call is on hold. Resume the call from its service counter before starting.";
  if(updatedAt===null||booking.ahead===null||!Number.isInteger(booking.ahead)||booking.ahead<0)return "Queue order isn’t available yet. Refresh the queue to check again.";
  if(booking.ahead>0)return "Earlier reservations for this professional must be handled first.";
  if(Date.parse(booking.slot.starts_at)>updatedAt)return "Service can’t start before the reserved time. Refresh if that time has passed.";
  return "";
}

function QueueBoard({session, tenant, onExpired}:{session:Session; tenant:Tenant; onExpired:()=>void}) {
  const [rows,setRows] = useState<Booking[]>([]);
  const [error,setError] = useState("");
  const [pending,setPending] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const [stale,setStale] = useState(false);
  const [updatedAt,setUpdatedAt] = useState<number|null>(null);
  const [query,setQuery] = useState("");
  const [filter,setFilter] = useState("active");
  const [day,setDay] = useState<QueueDay>("today");
  const [selectedDate,setSelectedDate] = useState("");
  const generation = useRef(0);
  const mutation = useRef(false);
  const callAttempt = useRef<{command:string;key:string}|null>(null);
  const invalidateRefresh = useCallback(()=>{generation.current++;},[]);
  const refresh = useCallback(async(signal?:AbortSignal)=>{
    const requestId=++generation.current;
    if(day==="date"&&!selectedDate)return;
    const parameters=new URLSearchParams({day});
    if(day==="date")parameters.set("date",selectedDate);
    try {
      const data=await request<Booking[]>(apiBase,`/schedule/queue?${parameters}`,{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(signal?.aborted||requestId!==generation.current)return;
      setRows(data);setError("");setLoaded(true);setStale(false);setUpdatedAt(Date.now());
    } catch(e) {
      if(signal?.aborted||requestId!==generation.current)return;
      setStale(true);
      setError(e instanceof Error?e.message:"Queue unavailable.");
      if(e instanceof ApiFailure&&(e.status===401||e.status===403)){
        setRows([]);setLoaded(false);setUpdatedAt(null);
        if(e.status===401)onExpired();
      }
    }
  },[session,tenant.id,onExpired,day,selectedDate]);
  useEffect(()=>{
    const c=new AbortController();
    const initial=setTimeout(()=>void refresh(c.signal),0);
    const timer=setInterval(()=>{if(!mutation.current)void refresh(c.signal);},10000);
    return()=>{clearTimeout(initial);clearInterval(timer);c.abort();invalidateRefresh();};
  },[refresh,invalidateRefresh]);
  async function action(b:Booking,a:"check_in"|"start"|"complete"|"no_show"|"cancel"|"skip") {
    if(mutation.current||!loaded||stale||(a==="start"&&startBlocker(b,updatedAt,pending,stale)))return;
    if(!window.confirm(`${a.replaceAll("_"," ")} ${tokenLabel(b.token_number)}?`))return;
    mutation.current=true;setPending(true);setError("");generation.current++;
    try {
      const opts={sessionRef:session.session_id,tenant:tenant.id};
      if(a==="start"&&!b.counter_id){
        const body={professional_id:b.slot.professional_id,expected_booking_id:b.id,expected_version:b.version};
        const command=JSON.stringify(body);
        if(callAttempt.current?.command!==command)callAttempt.current={command,key:crypto.randomUUID()};
        await request(apiBase,"/schedule/queue/call-next",{...opts,method:"POST",key:callAttempt.current.key,body});
      }
      else await request(apiBase,`/schedule/reception-bookings/${b.id}`,{...opts,method:"PATCH",body:{action:a,expected_version:b.version,...(a==="skip"?{skip_reason:"not_present"}:{})}});
      await refresh();
    } catch(e) {
      const message=e instanceof Error?e.message:"Action failed.";
      await refresh();setError(message);
    } finally {mutation.current=false;setPending(false);}
  }
  const waiting=rows.filter(b=>b.status==="checked_in");
  const serving=rows.filter(b=>b.status==="serving");
  const completed=rows.filter(b=>b.status==="completed");
  const confirmed=rows.filter(b=>b.status==="confirmed");
  function changeWindow(next:QueueDay,value:string) {
    invalidateRefresh();
    setDay(next);setSelectedDate(value);setRows([]);setLoaded(false);setError("");setUpdatedAt(null);
  }
  const shown=rows.filter(b=>(filter==="all"||(filter==="active"?active.has(b.status):b.status===filter))&&`${tokenLabel(b.token_number)} ${b.slot.professional} ${b.slot.service}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <div className="wf-command-head"><div><p className="sq-kicker"><span className="sq-pulse"/> Operations / Service floor</p><h1>Queue command</h1><p>Control arrivals, protected service order and completion from one workspace.</p></div><div className="wf-refresh"><span>{loaded?`Last refreshed ${updatedAt===null?"—":new Date(updatedAt).toLocaleTimeString()}`:"Not connected"}</span><button className="sq-outline" disabled={pending} onClick={()=>void refresh()}><RefreshCw size={16}/> Refresh</button></div></div>
    <div className="wf-command-stats">{[{label:"Reserved",rows:confirmed,Icon:CalendarDays},{label:"Checked in",rows:waiting,Icon:Users},{label:"In service",rows:serving,Icon:Activity},{label:"Completed",rows:completed,Icon:CheckCircle2}].map(({label,rows:items,Icon})=><article className="wf-metric" key={label}><Icon size={21}/><span>{label}</span><strong>{loaded?items.length:"—"}</strong><small>Within displayed queue</small></article>)}</div>
    {error&&<div className="wf-alert" role="alert">{error}</div>}
    {loaded&&stale&&<p role="status">Showing the last successful update. Queue actions are paused until refresh succeeds.</p>}
    <LiveQueueSessions session={session} tenant={tenant} onExpired={onExpired} onDispatched={()=>void refresh()}/>
    <QueueFairnessMonitor key={tenant.id+":"+session.session_id} tenant={tenant} session={session} onExpired={onExpired}/>
    <WalkInIntake session={session} tenant={tenant} disabled={pending} onIssued={()=>void refresh()} onExpired={onExpired}/>
    <section className="wf-floor"><div className="wf-floor-head"><div><p className="sq-kicker">Live service floor</p><h2>Reservations & tokens</h2><p>Business timezone: {tenant.timezone} · up to 100 records · refreshes every 10 seconds.</p></div><Link className="sq-outline" href="/operations">Scheduling studio <ArrowUpRight size={16}/></Link></div>
      <div className={"wf-queue-filters "+styles.boardFilters}>
        <label>Reservation date <select value={day} disabled={pending} onChange={event=>{
          const next = event.target.value as QueueDay;
          changeWindow(next,next==="date" ? selectedDate||localDate(new Date().toISOString(),tenant.timezone) : "");
        }}><option value="today">Today and overdue</option><option value="tomorrow">Tomorrow</option><option value="upcoming">Upcoming</option><option value="date">Choose a date</option></select></label>
        {day==="date"&&<label>Business date <input type="date" value={selectedDate} disabled={pending} onChange={event=>changeWindow(day,event.target.value)}/></label>}
      </div>
      <div className={"wf-queue-filters "+styles.boardFilters}><label>Find token, service or professional<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="e.g. WF-0042"/></label><label>Show <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Active reservations</option><option value="all">All displayed records</option><option value="checked_in">Checked in</option><option value="serving">In service</option><option value="completed">Completed</option></select></label></div>
      {!loaded?<div className="sq-empty" role="status"><Clock3 size={28}/>{day==="date"&&!selectedDate?"Choose a business date.":error?"Queue unavailable. Refresh to retry.":"Loading queue…"}</div>:shown.length===0?<div className="sq-empty"><Ticket size={32}/><h3>No matching tokens</h3><p>Check your filters or create a reservation in the scheduling studio.</p></div>:<div className="wf-queue-rows">{shown.map(b=>{
        const blocker=b.status==="checked_in"?startBlocker(b,updatedAt,pending,stale):"";
        const blockerId="start-blocker-"+b.id;
        return <article className="wf-queue-row" key={b.id}>
        <div className="wf-token"><small>QUEUE TOKEN</small><strong>{tokenLabel(b.token_number)}</strong><span>{b.slot.allocation.replaceAll("_"," ")}</span></div>
        <div><span className={`wf-status wf-status-${b.status}`}>{b.call_held?"on hold":b.status.replaceAll("_"," ")}</span><h3>{b.slot.service}</h3><p>{b.slot.professional}</p></div>
        <div><small>Reserved start</small><strong>{formatTime(b.slot.starts_at,b.slot.timezone)}</strong><small>Estimated finish: {formatTime(b.slot.estimated_finish,b.slot.timezone)}</small>{b.ahead!==null&&<small>{b.ahead} earlier active reservations</small>}</div>
        <div className="wf-queue-actions">{b.status==="confirmed"&&<><button className="sq-primary" disabled={pending||stale} onClick={()=>void action(b,"check_in")}>Check in</button><button className="sq-outline" disabled={pending||stale} onClick={()=>void action(b,"no_show")}>No show</button></>}{b.status==="checked_in"&&<button className="sq-primary" disabled={Boolean(blocker)} aria-describedby={blocker?blockerId:undefined} onClick={()=>void action(b,"start")}>{b.counter_id?"Start service":"Call & start"}</button>}{b.status==="checked_in"&&b.counter_id&&<><button className="sq-outline" disabled={pending||stale} onClick={()=>void action(b,"skip")}>Mark not present</button><button className="sq-outline" disabled={pending||stale} onClick={()=>void action(b,"cancel")}>Cancel call</button></>}{b.status==="serving"&&<button className="sq-primary" disabled={pending||stale} onClick={()=>void action(b,"complete")}>Complete</button>}{blocker&&<p id={blockerId} className={styles.startBlocker}>{blocker}</p>} {!active.has(b.status)&&<CheckCircle2 size={20} aria-label="Closed reservation"/>}</div>
      </article>;})}</div>}
    </section>
    <p className="wf-queue-note">Protected appointment order takes precedence. Calling a token starts service only when the server confirms that the professional is free and the reservation is eligible.</p>
  </>;
}

export default function QueuePage(){
  const {session,epoch}=useSession();
  return <WorkspaceGate kind="queue"><QueueWorkspace key={session?epoch:"signed-out"}/></WorkspaceGate>;
}
function QueueWorkspace(){
  const [theme,setTheme]=useState("dark");
  const {session,setSession,expireSession,signOut}=useSession();
  const [tenants,setTenants]=useState<Tenant[]>([]);
  const [tenantId,setTenantId]=useState("");
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  const onExpired=useCallback(()=>{if(session)expireSession(session.session_id);},[session,expireSession]);
  useEffect(()=>{
    if(!session)return;
    const c=new AbortController();
    request<{items:Tenant[]}>(apiBase,"/tenants?limit=100",{sessionRef:session.session_id,signal:c.signal}).then(r=>{
      if(c.signal.aborted)return;const allowed=r.items.filter(t=>roles.has(t.role)&&t.status==="active");setTenants(allowed);setTenantId(allowed[0]?.id??"");setLoaded(true);
    }).catch(e=>{if(!c.signal.aborted){setError(e instanceof Error?e.message:"Could not load businesses.");setLoaded(true);if(e instanceof ApiFailure&&e.status===401)expireSession(session.session_id);}});
    return()=>c.abort();
  },[session,expireSession]);
  const tenant=tenants.find(t=>t.id===tenantId);
  return <div className={`sq-shell wf-command wf-editorial-workspace${tenant?.role==="counter_staff"?" "+styles.operatorShell:tenant?" "+styles.staffShell:""}`} data-theme={theme}>
    <aside className={"wf-command-sidebar "+styles.sidebar}><Link className="wf-command-brand" href="/"><Layers3 size={25}/><span>WINTERFELL<small>BUSINESS / COMMAND</small></span></Link><nav aria-label="Business navigation"><Link href="/book"><ArrowUpRight size={18}/><span>Customer experience</span></Link>{session?.can_use_operations&&<Link href="/operations"><CalendarDays size={18}/><span>Scheduling studio</span></Link>}<Link href="/queue" aria-current="page"><Activity size={18}/><span>{tenant?.role==="counter_staff"?"Counter workspace":"Queue command"}</span></Link></nav><div className="wf-command-caption"><small>AUTHORISED STAFF ONLY</small><p>One schedule. Every service.</p></div></aside>
    <main id="wf-main" tabIndex={-1} className="wf-command-main"><div className={"wf-command-toolbar "+styles.toolbar}><span>Business workspace</span>{session&&<button className="sq-outline" onClick={()=>{signOut(session.session_id);}}>Sign out</button>}<button className="sq-icon" aria-label="Toggle theme" onClick={()=>setTheme(t=>t==="dark"?"light":"dark")}>{theme==="dark"?<Sun size={18}/>:<Moon size={18}/>}</button></div>
      {!session?<div className="wf-command-login"><p className="sq-kicker">Secure workspace</p><h1>Welcome to command.</h1><p>Sign in with an authorised business account to access real reservations.</p>{error&&<p className="sq-error" role="alert">{error}</p>}<div className="sq-auth"><SignIn onSession={s=>{setError("");setLoaded(false);setSession(s);}}/></div></div>:<><div className="wf-business-switch"><label htmlFor="queue-business">Business</label><select id="queue-business" value={tenantId} onChange={e=>setTenantId(e.target.value)}>{tenants.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></div>{error&&<p role="alert" className="sq-error">{error}</p>}{tenant?(tenant.role==="counter_staff"
        ?<CounterWorkspace key={`${session.session_id}:${tenant.id}`} session={session} tenant={tenant} onExpired={onExpired}/>
        :<QueueBoard key={`${session.user_id}:${tenant.id}`} session={session} tenant={tenant} onExpired={onExpired}/>):<p role="status">{loaded?"No authorised business available.":"Loading businesses…"}</p>}</>}
    </main>
  </div>;
}
