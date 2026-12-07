"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, Session, Tenant } from "../../lib/schedule-api";

type Counter = { id:string; name:string; service_id:string; assigned_user_ids:string[] };
type CounterStaff = { user_id:string; role:string };
const staffLabel=(member:CounterStaff)=>`${member.role.replaceAll("_"," ")} / ${member.user_id.slice(0,8)}`;

export function CounterStudio({session,tenant,services,onExpired}:{
  session:Session; tenant:Tenant; services:Service[]; onExpired:()=>void;
}){
  const [counters,setCounters]=useState<Counter[]>([]);
  const [staff,setStaff]=useState<CounterStaff[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const mutating=useRef(false);
  const revision=useRef(0);
  const invalidateRefresh=useCallback(()=>{revision.current++;},[]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const current=++revision.current;
    const scope={sessionRef:session.session_id,tenant:tenant.id,signal};
    try{
      const [nextCounters,nextStaff]=await Promise.all([
        request<Counter[]>(apiBase,"/queue/counters",scope),
        request<CounterStaff[]>(apiBase,"/queue/counter-staff",scope),
      ]);
      if(signal?.aborted||current!==revision.current)return;
      setCounters(nextCounters);setStaff(nextStaff);setLoaded(true);
      setError("");
    }catch(e){
      if(signal?.aborted||current!==revision.current)return;
      setCounters([]);setStaff([]);setLoaded(false);
      setError(e instanceof Error?e.message:"Counters could not be loaded.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }
  },[session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>void refresh(controller.signal),0);
    return()=>{clearTimeout(timer);controller.abort();invalidateRefresh();};
  },[refresh,invalidateRefresh]);

  async function save(path:string,method:string,body:unknown,success:string){
    if(!loaded||mutating.current)return false;
    mutating.current=true;revision.current++;
    setBusy(true);setError("");setNotice("");
    try{
      await request(apiBase,path,{method,body,sessionRef:session.session_id,tenant:tenant.id});
      await refresh();
      setNotice(success);
      return true;
    }catch(e){
      setError(e instanceof Error?e.message:"Counter change failed.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      return false;
    }finally{mutating.current=false;setBusy(false);}
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget, data=new FormData(form);
    if(await save("/queue/counters","POST",{name:data.get("name"),service_id:data.get("service")},"Counter created."))form.reset();
  }
  function assign(counter:Counter,member:string,assigned:boolean){
    if(!member)return Promise.resolve(false);
    return save(`/queue/counters/${encodeURIComponent(counter.id)}/assignments/${encodeURIComponent(member)}`,
      "PUT",{assigned},assigned?"Staff assigned.":"Assignment removed.");
  }
  return <section className="sq-section" id="service-counters">
    <div className="sq-section-head"><div><p className="sq-kicker">Service floor</p><h2>Service counters</h2></div>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh counters</button>
    </div>
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p role="status" className="sq-positive">{notice}</p>}
    {!loaded?<p role="status">{error?"Counter data unavailable.":"Loading counters."}</p>:<>
      <div className="sq-panel"><form className="sq-form" onSubmit={create}>
        <h3>Create a counter</h3>
        <label>Counter name<input name="name" required maxLength={60} disabled={busy}/></label>
        <label>Counter service<select name="service" required disabled={busy}><option value="">Choose service</option>
          {services.filter(service=>service.active).map(service=><option key={service.id} value={service.id}>{service.name}</option>)}
        </select></label>
        <button className="sq-primary" disabled={busy||!services.some(service=>service.active)}>Create counter</button>
      </form></div>
      {!counters.length&&<p>No service counters have been created.</p>}
      <div className="sq-list">{counters.map(counter=>{
        const candidates=staff.filter(member=>!counter.assigned_user_ids.includes(member.user_id));
        return <article className="sq-panel" key={counter.id}>
          <div><h3>{counter.name}</h3><p>{services.find(service=>service.id===counter.service_id)?.name??"Service unavailable"}</p>
          {counter.assigned_user_ids.length===0?<p>No assigned staff.</p>:<ul>{counter.assigned_user_ids.map(id=>{
            const member=staff.find(candidate=>candidate.user_id===id);
            return <li key={id}>{member?staffLabel(member):id.slice(0,8)}{" "}
              <button type="button" className="sq-outline" disabled={busy} aria-label={`Remove ${id.slice(0,8)} from ${counter.name}`}
                onClick={()=>{if(window.confirm(`Remove this assignment from ${counter.name}?`))void assign(counter,id,false);}}>Remove</button>
            </li>;
          })}</ul>}</div>
          <form className="sq-form" onSubmit={async event=>{
            event.preventDefault();
            const form=event.currentTarget;
            const member=String(new FormData(form).get("member")??"");
            if(await assign(counter,member,true))form.reset();
          }}>
            <label>Staff for {counter.name}<select name="member" required disabled={busy||!candidates.length}>
              <option value="">Choose active staff</option>
              {candidates.map(member=><option key={member.user_id} value={member.user_id}>{staffLabel(member)}</option>)}
            </select></label>
            <button className="sq-primary" disabled={busy||!candidates.length}>Assign staff</button>
          </form>
        </article>;
      })}</div>
      <p>Assignments do not change staff roles. Counter-based token routing is not enabled yet.</p>
    </>}
  </section>;
}
