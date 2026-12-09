"use client";

import {useEffect,useEffectEvent,useRef,useState} from "react";
import type {FormEvent} from "react";
import {apiBase,ApiFailure,formatTime,request} from "../../lib/schedule-api";
import type {Professional,Session,Tenant} from "../../lib/schedule-api";
import {estimatedFinishCutoff} from "../../../../packages/schedule-client/finish-filter";
import {SlotAssignmentFields,slotAssignment} from "../operations/slot-assignment";

type Policy={version:number;enabled:boolean;remaining:number;window_start:string;window_end:string};

export function AutoWalkInWindow({session,tenant,laneId,canApprove,onExpired,onChanged}:{
  session:Session;tenant:Tenant;laneId:string;canApprove:boolean;onExpired:()=>void;onChanged:()=>void;
}){
  const path="/queue/sessions/"+encodeURIComponent(laneId)+"/auto-walk-in";
  const [open,setOpen]=useState(false);
  const [policy,setPolicy]=useState<Policy|null|undefined>();
  const [professionals,setProfessionals]=useState<Professional[]>([]);
  const [reload,setReload]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [confirmStop,setConfirmStop]=useState(false);
  const mutation=useRef<AbortController|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  const sessionRef=session.session_id;
  const tenantId=tenant.id;
  useEffect(()=>()=>mutation.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    const scope={sessionRef,tenant:tenantId,signal:ctrl.signal};
    void Promise.all([request<Policy|null>(apiBase,path,scope),
      request<Professional[]>(apiBase,"/schedule/professionals",scope)]).then(([value,people])=>{
      if(!ctrl.signal.aborted){setPolicy(value);setProfessionals(people);}
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)expire();
      else setError(e instanceof Error?e.message:"Automatic capacity settings could not be loaded.");
    });
    return()=>ctrl.abort();
  },[open,path,sessionRef,tenantId,reload]);

  const refresh=()=>{setPolicy(undefined);setError("");setConfirmStop(false);setReload(n=>n+1);};
  async function change(body:object,stop=false){
    if(mutation.current)return;
    const ctrl=new AbortController();
    mutation.current=ctrl;setBusy(true);setError("");setNotice("");
    try{
      const value=await request<Policy>(apiBase,path+(stop?"/stop":""),{
        method:stop?"PATCH":"PUT",body,sessionRef,tenant:tenantId,signal:ctrl.signal,
      });
      if(ctrl.signal.aborted)return;
      setPolicy(value);setConfirmStop(false);onChanged();
      setNotice(stop?"Automatic walk-in capacity stopped. Existing calls and bookings are unchanged."
        :"Window approved. Staff can use a safe gap on Call Next.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      if(e instanceof ApiFailure&&e.status===409)refresh();
      setError(e instanceof Error?e.message:"The policy change could not be confirmed.");
    }finally{
      if(mutation.current===ctrl)mutation.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }
  function approve(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canApprove||busy||policy===undefined)return;
    const fields=new FormData(event.currentTarget);
    const local=(name:string)=>{
      const value=String(fields.get(name)??"");
      return value.length===16?estimatedFinishCutoff(value.slice(0,10),value.slice(11),tenant.timezone):null;
    };
    const start=local("start"),end=local("end");
    if(start===null||end===null||end<=start||end-start>8*3600000){
      setError("Choose unambiguous times in business time, in order and at most eight hours apart.");return;
    }
    if(fields.get("approve")!=="on")return;
    void change({...slotAssignment(fields),professional_id:fields.get("professional"),budget:Number(fields.get("budget")),
      buffer_min:Number(fields.get("buffer")),expected_version:policy?.version??0,
      window_start:new Date(start).toISOString(),window_end:new Date(end).toISOString()});
  }

  return <details className="sq-panel wf-config-card" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Automatic walk-in capacity</summary>
    {open&&<>
      <p>Approve a window for this queue. If there’s no existing reserve, Call Next can create one safe walk-in gap for the next eligible ticket. Appointments stay protected.</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={refresh}>Refresh automatic capacity</button>
      {policy===undefined&&!error&&<p role="status">Loading approved window.</p>}
      {policy===null&&<p>No automatic window approved.</p>}
      {policy&&<div>
        <p><strong>{policy.enabled?"Approved window":"Stopped"}</strong> · {policy.remaining} uses remaining</p>
        <p>{formatTime(policy.window_start,tenant.timezone)} to {formatTime(policy.window_end,tenant.timezone)}</p>
        {policy.enabled&&!confirmStop&&<button type="button" className="sq-outline" disabled={busy}
          onClick={()=>setConfirmStop(true)}>Stop automatic capacity</button>}
        {policy.enabled&&confirmStop&&<button type="button" className="sq-outline" disabled={busy}
          onClick={()=>void change({expected_version:policy.version},true)}>Confirm stop</button>}
      </div>}
      {canApprove&&policy!==undefined&&<form className="sq-form" onSubmit={approve}>
        <fieldset disabled={busy}>
          <legend>{policy?.enabled?"Replace approved window":"Approve automatic window"} · {tenant.timezone}</legend>
          <div className="wf-form-grid">
            <label>Professional<select name="professional" defaultValue="" required><option value="">Choose</option>
              {professionals.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <SlotAssignmentFields sessionRef={sessionRef} tenant={tenantId}/>
            <label>Window start<input name="start" type="datetime-local" required/></label>
            <label>Window end<input name="end" type="datetime-local" required/></label>
            <label>Maximum automatic calls<input name="budget" type="number" min="1" max="4" defaultValue="1" required/></label>
            <label>Buffer minutes<input name="buffer" type="number" min="0" max="120" defaultValue="10" required/></label>
          </div>
          <label><input key={policy?.version??0} type="checkbox" name="approve" required/> Approve this window and call limit</label>
        </fieldset>
        <button className="sq-primary" disabled={busy||!professionals.length}>Save approved window</button>
      </form>}
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </details>;
}
