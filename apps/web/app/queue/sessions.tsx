"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, Session, Tenant } from "../../lib/schedule-api";
import { WaitingTokens } from "./waiting-tokens";
import { WaitingRoomControls } from "./waiting-room-controls";
import { KioskControls } from "./kiosk-controls";
import styles from "./sessions.module.css";

type Lane = { id:string; service_id:string; business_date:string; status:"open"|"paused"|"closed"; version:number };
type Action = "pause"|"resume"|"close";

export function LiveQueueSessions({session,tenant,onExpired,onDispatched}:{
  session:Session; tenant:Tenant; onExpired:()=>void; onDispatched:()=>void;
}){
  const manager=tenant.role==="owner"||tenant.role==="manager";
  const [open,setOpen]=useState(false);
  const [lanes,setLanes]=useState<Lane[]|null>(null);
  const [services,setServices]=useState<Service[]>([]);
  const [busy,setBusy]=useState(false);
  const [checking,setChecking]=useState(false);
  const [recovery,setRecovery]=useState<"accepted"|"unconfirmed"|null>(null);
  const refreshButton=useRef<HTMLButtonElement>(null);
  const checkingRef=useRef(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const epoch=useRef(0);
  const writing=useRef(false);
  const invalidate=useCallback(()=>{epoch.current++;},[]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const requestId=++epoch.current;
    const scope={sessionRef:session.session_id,tenant:tenant.id,signal};
    try{
      const [next,available]=await Promise.all([
        request<Lane[]>(apiBase,"/queue/sessions",scope),
        request<{items:Service[]}>(apiBase,"/services",scope),
      ]);
      if(signal?.aborted||requestId!==epoch.current)return;
      setLanes(next);setServices(available.items);setError("");
      return true;
    }catch(e){
      if(signal?.aborted||requestId!==epoch.current)return;
      setLanes(null);setServices([]);
      setError(e instanceof Error?e.message:"Could not load queue sessions.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      return false;
    }
  },[session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>void refresh(controller.signal),0);
    return()=>{clearTimeout(timer);controller.abort();invalidate();};
  },[open,refresh,invalidate]);

  useEffect(()=>{
    if(recovery&&document.activeElement===document.body)refreshButton.current?.focus();
  },[recovery]);

  async function checkSessions(){
    if(writing.current||checkingRef.current)return;
    checkingRef.current=true;setChecking(true);setError("");setNotice("");
    try{
      if(await refresh()&&recovery){
        setRecovery(null);
        setNotice("Queue sessions refreshed. Check the current status before making another change.");
      }
    }finally{checkingRef.current=false;setChecking(false);}
  }

  async function update(path:string,method:string,body:unknown,success:string){
    if(!manager||!lanes||writing.current||checkingRef.current||recovery)return false;
    writing.current=true;invalidate();setBusy(true);setError("");setNotice("");
    try{
      await request(apiBase,path,{method,body,tenant:tenant.id,sessionRef:session.session_id});
      if(await refresh())setNotice(success);
      else setRecovery("accepted");
      return true;
    }catch(e){
      if(!(e instanceof ApiFailure)||e.status>=500){
        setLanes(null);setServices([]);setRecovery("unconfirmed");
        return false;
      }
      const message=e instanceof Error?e.message:"Queue session update failed.";
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        else if([403,404,409].includes(e.status))await refresh();
      }
      setError(message);return false;
    }finally{writing.current=false;setBusy(false);}
  }
  async function start(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const serviceId=new FormData(form).get("service");
    if(serviceId&&await update("/queue/sessions","POST",{service_id:serviceId},"Queue session opened."))form.reset();
  }
  function change(lane:Lane,action:Action){
    if(action==="close"&&!window.confirm("Close this queue session? A closed session cannot reopen."))return;
    const label={pause:"paused",resume:"resumed",close:"closed"}[action];
    void update(`/queue/sessions/${encodeURIComponent(lane.id)}`,"PATCH",
      {action,expected_version:lane.version},`Queue session ${label}.`);
  }
  const locked=busy||checking||Boolean(recovery);
  const eligible=services.filter(service=>service.active&&service.mode!=="appointment_only"&&
    !lanes?.some(lane=>lane.service_id===service.id));
  return <details className={`sq-panel ${styles.panel}`} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Service queue sessions</summary>
    <div className="sq-form">
      <p>Manage the waiting line and call the next token using a protected walk-in reserve.</p>
      {error&&<p className="sq-error" role="alert">{error}</p>}
      {notice&&<p className="sq-positive" role="status">{notice}</p>}
      {checking&&<p role="status">Refreshing queue sessions. Session changes are paused.</p>}
      {recovery&&!checking&&<p role="status">{recovery==="accepted"
        ?"The server accepted the session change, but the current list could not be refreshed. Select Refresh sessions to check."
        :"The session change could not be confirmed. Select Refresh sessions to check. No change will be sent again."}</p>}
      {open&&lanes===null&&!error&&!recovery&&!checking&&<p role="status">Loading queue sessions.</p>}
      {lanes?.length===0&&<p>No open or paused queue sessions.</p>}
      {lanes?.map(lane=><div key={lane.id}>
        <h3>{services.find(service=>service.id===lane.service_id)?.name??"Service unavailable"}</h3>
        <p>{lane.status==="open"?"Open":"Paused"} / Business date {lane.business_date}</p>
        {manager&&<div className="sq-actions">
          {lane.status==="open"?<button type="button" className="sq-outline" disabled={locked} onClick={()=>change(lane,"pause")}>Pause session</button>
            :<button type="button" className="sq-outline" disabled={locked} onClick={()=>change(lane,"resume")}>Resume session</button>}
          <button type="button" className="sq-outline" disabled={locked} onClick={()=>change(lane,"close")}>Close session</button>
        </div>}
        {manager&&<>
          <WaitingRoomControls session={session} tenant={tenant} laneId={lane.id} disabled={locked}/>
          <KioskControls session={session} tenant={tenant} laneId={lane.id} disabled={locked}/>
        </>}
        <WaitingTokens session={session} tenant={tenant} laneId={lane.id} businessDate={lane.business_date}
          serviceName={services.find(service=>service.id===lane.service_id)?.name??"this service"}
          dispatchAllowed={lane.status==="open"} disabled={locked} onExpired={onExpired} onDispatched={onDispatched}/>
      </div>)}
      {manager&&lanes&&<form className="sq-form" onSubmit={start}>
        <label>Service to open<select name="service" required disabled={locked||!eligible.length}>
          <option value="">Choose a service</option>
          {eligible.map(service=><option key={service.id} value={service.id}>{service.name}</option>)}
        </select></label>
        <button className="sq-primary" disabled={locked||!eligible.length}>Open queue session</button>
      </form>}
      <button ref={refreshButton} type="button" className="sq-outline" disabled={busy} aria-disabled={checking}
        onClick={()=>void checkSessions()}>Refresh sessions</button>
    </div>
  </details>;
}
