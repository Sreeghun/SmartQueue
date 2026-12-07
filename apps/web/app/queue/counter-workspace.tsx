"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Ticket = {id:string;number:number;version:number};
type Station = {
  id:string;name:string;service:string;session_id:string|null;session_status:string|null;
  waiting:number;next_token:Ticket|null;
  active:(Ticket & {status:"checked_in"|"serving";starts_at:string})|null;
};
type Available = {counters:{id:string}[];slots:{id:string;professional:string;starts_at:string}[];timezone:string};

export function CounterWorkspace({session,tenant,onExpired}:{
  session:Session;tenant:Tenant;onExpired:()=>void;
}){
  const [stations,setStations]=useState<Station[]|null>(null);
  const [choices,setChoices]=useState<{station:string;session:string;data:Available}|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [asOf,setAsOf]=useState<number|null>(null);
  const updating=useRef(false);
  const generation=useRef(0);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  const key=useRef<{command:string;value:string}|null>(null);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const epoch=++generation.current;
    try{
      const rows=await request<Station[]>(apiBase,"/queue/my-counters",{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(signal?.aborted||epoch!==generation.current)return;
      setStations(rows);setError("");setAsOf(Date.now());
    }catch(e){
      if(signal?.aborted||epoch!==generation.current)return;
      setStations(null);setChoices(null);setAsOf(null);
      setError(e instanceof Error?e.message:"Counter workspace is unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }
  },[session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    const controller=new AbortController();
    const first=setTimeout(()=>void refresh(controller.signal),0);
    const timer=setInterval(()=>{if(!updating.current)void refresh(controller.signal);},10000);
    return()=>{clearTimeout(first);clearInterval(timer);controller.abort();invalidate();};
  },[refresh,invalidate]);

  async function perform(work:()=>Promise<string|void>, after:boolean){
    if(updating.current)return;
    updating.current=true;generation.current++;setBusy(true);setError("");setNotice("");
    try{
      const note=await work();
      if(after){setChoices(null);await refresh();}
      if(note)setNotice(note);
    }catch(e){
      const message=e instanceof Error?e.message:"The request could not be confirmed. Try again.";
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        if([403,404,409].includes(e.status)){setChoices(null);await refresh();}
      }
      setError(message);
    }finally{updating.current=false;setBusy(false);}
  }
  const scope={tenant:tenant.id,sessionRef:session.session_id};
  const route=(id:string)=>"/queue/sessions/"+encodeURIComponent(id);
  function find(row:Station){
    if(!row.session_id)return;
    const lane=row.session_id;
    void perform(async()=>{
      setChoices(null);
      const list=await request<Available>(apiBase,route(lane)+"/dispatch-options",scope);
      setChoices({station:row.id,session:lane,data:list});
    },false);
  }
  function call(event:FormEvent<HTMLFormElement>,row:Station){
    event.preventDefault();
    const reserve=new FormData(event.currentTarget).get("reserve");
    if(!row.session_id||row.session_status!=="open"||!row.next_token||!choices||
      choices.station!==row.id||choices.session!==row.session_id||!choices.data.slots.some(slot=>slot.id===reserve))return;
    const path=route(row.session_id)+"/call-next";
    const body={counter_id:row.id,slot_id:reserve,expected_token_id:row.next_token.id,expected_version:row.next_token.version};
    const command=JSON.stringify({path,body});
    if(key.current?.command!==command)key.current={command,value:crypto.randomUUID()};
    const idempotency=key.current.value;
    void perform(async()=>{
      const result=await request<{token_number:number}>(apiBase,path,{...scope,method:"POST",body,key:idempotency});
      key.current=null;
      return tokenLabel(result.token_number)+" called to "+row.name+".";
    },true);
  }
  function advance(row:Station,action:"start"|"complete"|"cancel"|"skip"){
    const token=row.active;
    if(!token||busy)return;
    if(action==="cancel"&&!window.confirm("Cancel the call for "+tokenLabel(token.number)+"?"))return;
    if(action==="skip"&&!window.confirm("Mark "+tokenLabel(token.number)+" as not present and release the counter?"))return;
    void perform(async()=>{
      await request(apiBase,"/schedule/reception-bookings/"+encodeURIComponent(token.id),{
        ...scope,method:"PATCH",body:{action,expected_version:token.version,
          ...(action==="skip"?{skip_reason:"not_present"}:{})},
      });
      return tokenLabel(token.number)+({start:" is now being served.",complete:" completed.",cancel:" call cancelled.",skip:" marked not present."}[action]);
    },true);
  }
  return <>
    <div className="wf-command-head"><div><p className="sq-kicker">Staff / Assigned stations</p>
      <h1>Counter workspace</h1><p>Call the next walk-in and manage service at your assigned counters.</p></div>
      <button className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh counters</button>
    </div>
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {notice&&<p className="sq-positive" role="status">{notice}</p>}
    {stations===null&&!error&&<p role="status">Loading your counters.</p>}
    {stations?.length===0&&<p role="status">No counters assigned to you for this business.</p>}
    {stations?.map(row=>{
      const active=row.active;
      const configured=choices?.station===row.id&&choices.session===row.session_id?choices.data:null;
      return <section key={row.id} className="sq-panel sq-form" aria-label={row.name}>
        <div><p className="sq-kicker">{row.service}</p><h2>{row.name}</h2>
          <p>{row.waiting} waiting · {row.session_status==="open"?"Queue open":row.session_status==="paused"?"Queue paused":"No open queue"}</p></div>
        {active?<><p><strong>{tokenLabel(active.number)}</strong> · {active.status==="serving"?"In service":"Called · "+formatTime(active.starts_at,tenant.timezone)}</p>
          <div className="sq-actions">
            {active.status==="checked_in"?<>
              <button className="sq-primary" disabled={busy||asOf===null||Date.parse(active.starts_at)>asOf}
                onClick={()=>advance(row,"start")}>Start service</button>
              <button className="sq-outline" disabled={busy} onClick={()=>advance(row,"skip")}>Mark not present</button>
              <button className="sq-outline" disabled={busy} onClick={()=>advance(row,"cancel")}>Cancel call</button>
            </>:<button className="sq-primary" disabled={busy} onClick={()=>advance(row,"complete")}>Complete service</button>}
          </div></>:row.session_status==="open"&&row.next_token&&<>
            <p>Next: <strong>{tokenLabel(row.next_token.number)}</strong></p>
            <button className="sq-outline" disabled={busy} onClick={()=>find(row)}>Find walk-in reserves</button>
            {configured&&(!configured.counters.some(c=>c.id===row.id)||!configured.slots.length
              ?<p>No eligible walk-in reserve for this counter right now.</p>
              :<form className="sq-form" onSubmit={event=>call(event,row)}>
                <label>Walk-in reserve <select name="reserve" required disabled={busy}>
                  <option value="">Choose a reserve</option>
                  {configured.slots.map(slot=><option key={slot.id} value={slot.id}>
                    {slot.professional} / {formatTime(slot.starts_at,configured.timezone)}
                  </option>)}
                </select></label>
                <button className="sq-primary" disabled={busy}>Call {tokenLabel(row.next_token.number)}</button>
              </form>)}
          </>}
      </section>;
    })}
  </>;
}
