"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import styles from "./counter-workspace.module.css";

type Ticket = {id:string;number:number;version:number};
type Station = {
  id:string;name:string;service:string;session_id:string|null;session_status:string|null;
  waiting:number;next_token:Ticket|null;
  active:(Ticket & {status:"checked_in"|"serving";starts_at:string;call_repeated?:boolean;call_held?:boolean;expected_end?:string|null})|null;
};
type Available = {counters:{id:string}[];slots:{id:string;professional:string;starts_at:string}[];timezone:string;auto_reserve_version?:number|null};

type Review = {station:string;session:string;token:string;version:number;data:Available|null};

function matchesReview(review:Review,row:Station){
  return row.id===review.station&&row.session_id===review.session&&row.session_status==="open"&&
    !row.active&&row.next_token?.id===review.token&&row.next_token.version===review.version;
}

export function CounterWorkspace({session,tenant,onExpired}:{
  session:Session;tenant:Tenant;onExpired:()=>void;
}){
  const [stations,setStations]=useState<Station[]|null>(null);
  const [choices,setChoices]=useState<Review|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [unconfirmed,setUnconfirmed]=useState(false);
  const unsettled=useRef(false);
  const recoveryHeading=useRef<HTMLHeadingElement>(null);
  const refreshButton=useRef<HTMLButtonElement>(null);
  const pageHeading=useRef<HTMLHeadingElement>(null);
  const [asOf,setAsOf]=useState<number|null>(null);
  const guidancePrefix=useId();
  const reviewFocus=useRef<{trigger:HTMLButtonElement;station:string}|null>(null);
  const updating=useRef(false);
  const reading=useRef(false);
  const generation=useRef(0);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  const key=useRef<{command:string;value:string}|null>(null);
  const refresh=useCallback(async(signal?:AbortSignal, recover=false)=>{
    const epoch=++generation.current;
    reading.current=true;
    setRefreshing(true);
    try{
      const rows=await request<Station[]>(apiBase,"/queue/my-counters",{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(signal?.aborted||epoch!==generation.current)return;
      if(!Array.isArray(rows))throw new Error("Counter status could not be verified.");
      setStations(rows);
      setChoices(review=>review?.data&&!rows.some(row=>matchesReview(review,row))?{...review,data:null}:review);
      setError("");setAsOf(Date.now());
      if(recover&&unsettled.current){
        unsettled.current=false;
        if(document.activeElement===refreshButton.current||document.activeElement===document.body)pageHeading.current?.focus();
        setUnconfirmed(false);
        setNotice("Counter status refreshed. Review the current token before taking another action.");
      }
    }catch(e){
      if(signal?.aborted||epoch!==generation.current)return;
      setStations(null);setChoices(null);setAsOf(null);
      setError(e instanceof Error?e.message:"Counter workspace is unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }finally{
      if(!signal?.aborted&&epoch===generation.current){reading.current=false;setRefreshing(false);}
    }
  },[session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    const controller=new AbortController();
    const first=setTimeout(()=>void refresh(controller.signal),0);
    const timer=setInterval(()=>{if(!updating.current&&!unsettled.current)void refresh(controller.signal);},10000);
    return()=>{clearTimeout(first);clearInterval(timer);controller.abort();invalidate();};
  },[refresh,invalidate]);

  useEffect(()=>{
    if(unconfirmed)recoveryHeading.current?.focus();
  },[unconfirmed]);

  useEffect(()=>{
    const pending=reviewFocus.current;
    if(busy||!pending)return;
    reviewFocus.current=null;
    if(choices?.data&&choices.station===pending.station&&document.activeElement===pending.trigger){
      document.getElementById(guidancePrefix+"-review-"+pending.station)?.focus();
    }
  },[busy,choices,guidancePrefix]);

  async function perform(work:()=>Promise<string|void>, after:boolean){
    if(updating.current||unsettled.current)return;
    updating.current=true;generation.current++;reading.current=false;setRefreshing(false);setBusy(true);setError("");setNotice("");
    try{
      const note=await work();
      if(after){setChoices(null);await refresh();}
      if(note)setNotice(note);
    }catch(e){
      if(after&&(!(e instanceof ApiFailure)||e.status>=500)){
        unsettled.current=true;
        setUnconfirmed(true);setChoices(null);setStations(null);setAsOf(null);
        return;
      }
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
  function find(row:Station,event:MouseEvent<HTMLButtonElement>){
    if(reading.current||updating.current||!row.session_id||row.session_status!=="open"||row.active||!row.next_token)return;
    if(event.detail===0)reviewFocus.current={trigger:event.currentTarget,station:row.id};
    const lane=row.session_id;
    const {id:token,version}=row.next_token;
    void perform(async()=>{
      setChoices(null);
      const list=await request<Available>(apiBase,route(lane)+"/dispatch-options",scope);
      setChoices({station:row.id,session:lane,token,version,data:list});
    },false);
  }
  function call(event:FormEvent<HTMLFormElement>,row:Station){
    event.preventDefault();
    const reserve=new FormData(event.currentTarget).get("reserve");
    if(reading.current||updating.current||!choices?.data||!matchesReview(choices,row)||!choices.data.counters.some(counter=>counter.id===row.id)||
      (choices.data.slots.length?!choices.data.slots.some(slot=>slot.id===reserve):!choices.data.auto_reserve_version))return;
    const path=route(choices.session)+"/call-next";
    const body={counter_id:choices.station,expected_token_id:choices.token,expected_version:choices.version,
      ...(choices.data.slots.length?{slot_id:reserve}:{auto_reserve_version:choices.data.auto_reserve_version})};
    const command=JSON.stringify({path,body});
    if(key.current?.command!==command)key.current={command,value:crypto.randomUUID()};
    const idempotency=key.current.value;
    void perform(async()=>{
      const result=await request<{token_number:number}>(apiBase,path,{...scope,method:"POST",body,key:idempotency});
      key.current=null;
      return tokenLabel(result.token_number)+" called to "+row.name+".";
    },true);
  }
  function adjustEstimate(event:FormEvent<HTMLFormElement>,row:Station){
    event.preventDefault();
    const token=row.active;
    const minutes=Number(new FormData(event.currentTarget).get("remaining"));
    if(!token||token.status!=="serving"||busy||reading.current||
      !Number.isSafeInteger(minutes)||minutes<1||minutes>1440)return;
    void perform(async()=>{
      await request(apiBase,"/schedule/reception-bookings/"+encodeURIComponent(token.id),{
        ...scope,method:"PATCH",body:{action:"extend",expected_version:token.version,remaining_min:minutes},
      });
      return tokenLabel(token.number)+" finish estimate updated. Later appointments were not moved.";
    },true);
  }
  function advanceFromGuidance(event:MouseEvent<HTMLButtonElement>,row:Station,guidanceId:string,action:"resume_call"|"start"){
    if(event.detail===0&&document.activeElement===event.currentTarget){
      document.getElementById(guidanceId)?.focus({preventScroll:true});
    }
    advance(row,action);
  }
  function advance(row:Station,action:"start"|"complete"|"cancel"|"skip"|"recall"|"hold_call"|"resume_call"|"transfer_call",destination?:Station){
    const token=row.active;
    if(!token||busy||reading.current)return;
    if(action==="start"&&(token.status!=="checked_in"||token.call_held||asOf===null||
      !Number.isFinite(Date.parse(token.starts_at))||Date.parse(token.starts_at)>asOf))return;
    if(action==="recall"&&(token.status!=="checked_in"||token.call_repeated||token.call_held))return;
    if(action==="transfer_call"&&(!token.call_held||!destination||destination.id===row.id||
      destination.active||destination.session_id!==row.session_id||destination.session_status!=="open"))return;
    if(action==="transfer_call"&&!window.confirm("Move "+tokenLabel(token.number)+" to "+destination?.name+"? It will stay on hold until resumed."))return;
    if(action==="cancel"&&!window.confirm("Cancel the call for "+tokenLabel(token.number)+"?"))return;
    if(action==="skip"&&!window.confirm("Mark "+tokenLabel(token.number)+" as not present and release the counter?"))return;
    void perform(async()=>{
      await request(apiBase,"/schedule/reception-bookings/"+encodeURIComponent(token.id),{
        ...scope,method:"PATCH",body:{action,expected_version:token.version,
          ...(action==="skip"?{skip_reason:"not_present"}:{}),
          ...(action==="transfer_call"?{target_counter_id:destination?.id}:{})},
      });
      return tokenLabel(token.number)+({start:" is now being served.",complete:" completed.",cancel:" call cancelled.",skip:" marked not present.",recall:" called again to "+row.name+".",hold_call:" placed on hold.",
        resume_call:" call resumed.",transfer_call:" moved to "+destination?.name+" and remains on hold."}[action]);
    },true);
  }
  return <>
    <div className="wf-command-head"><div><p className="sq-kicker">Assigned stations</p>
      <h1 ref={pageHeading} tabIndex={-1}>Your counters</h1><p>Call walk-ins and manage service.</p></div>
      {!unconfirmed&&<button className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh counters</button>}
    </div>
    {unconfirmed&&<section className={styles.recovery} aria-labelledby={guidancePrefix+"-refresh"}>
      <h2 id={guidancePrefix+"-refresh"} ref={recoveryHeading} tabIndex={-1}>Counter action not confirmed</h2>
      <p>The action may have gone through. Refresh to read the current counter status; nothing will be sent again.</p>
      <button ref={refreshButton} type="button" className="sq-primary" aria-disabled={refreshing}
        onClick={()=>{if(!reading.current)void refresh(undefined,true);}}>Refresh counters</button>
    </section>}
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {choices?.data===null&&<p role="status">The reviewed queue token or counter changed. Find walk-in reserves again before calling.</p>}
    {notice&&<p className="sq-positive" role="status">{notice}</p>}
    {stations===null&&!error&&!unconfirmed&&<p role="status">Loading your counters.</p>}
    {stations?.length===0&&<p role="status">No counters assigned to you for this business.</p>}
    {stations?.map(row=>{
      const active=row.active;
      const startTime=active?Date.parse(active.starts_at):Number.NaN;
      const canStart=asOf!==null&&Number.isFinite(startTime)&&startTime<=asOf;
      const scheduledLabel=active&&Number.isFinite(startTime)?formatTime(active.starts_at,tenant.timezone):null;
      const guidanceId=guidancePrefix+"-"+row.id;
      const nextStep=active?.status==="serving"?{
        title:"Complete when service ends",
        detail:"If you need more time, update the finish estimate below.",
      }:active?.call_held?{
        title:"Resume the call first",
        detail:"Resuming does not start service.",
      }:active&&canStart?{
        title:"Start when the customer is ready",
        detail:"Only start service once the customer is at this counter.",
      }:active?{
        title:"Wait for the reserved time",
        detail:scheduledLabel
          ?"Start service is available at "+scheduledLabel+". Counter status refreshes automatically."
          :"The start time is unavailable. Refresh counters before starting service.",
      }:null;
      const destinations=stations.filter(candidate=>candidate.id!==row.id&&!candidate.active&&
        candidate.session_status==="open"&&candidate.session_id===row.session_id);
      const configured=choices&&matchesReview(choices,row)?choices.data:null;
      return <section key={row.id} className={`sq-panel sq-form ${styles.station}`} aria-label={row.name}>
        <div><p className="sq-kicker">{row.service}</p><h2>{row.name}</h2>
          <p>{row.waiting} waiting · {row.session_status==="open"?"Queue open":row.session_status==="paused"?"Queue paused":"No open queue"}</p></div>
        {row.session_status==="paused"&&<p className={styles.pauseNote}>
          <strong>New calls are paused.</strong>{" "}
          {active?"Keep managing the visit already at this counter. ":""}
          {row.waiting>0?"Waiting tickets keep their place. ":""}
          Calling the next ticket becomes available when the queue resumes.
        </p>}
        {active?<><p><strong>{tokenLabel(active.number)}</strong> · {active.status==="serving"?"In service":active.call_held?"On hold · service not started":(active.call_repeated?"Called again · ":"Called · ")+(scheduledLabel??"Time unavailable")}</p>
          {nextStep&&<div id={guidanceId} className={styles.nextStep} tabIndex={-1}>
            <p className="sq-kicker">Next step</p>
            <p><strong>{nextStep.title}</strong></p>
            <p>{nextStep.detail}</p>
          </div>}
          <div className={`sq-actions ${styles.recoveryActions}`}>
            {active.status==="checked_in"?<>
              {active.call_held&&<button className="sq-primary" disabled={busy||refreshing} aria-describedby={guidanceId}
                onClick={event=>advanceFromGuidance(event,row,guidanceId,"resume_call")}>Resume call</button>}
              <button className={active.call_held?"sq-outline":"sq-primary"} disabled={busy||refreshing||active.call_held||!canStart}
                aria-describedby={active.call_held?undefined:guidanceId} onClick={event=>advanceFromGuidance(event,row,guidanceId,"start")}>Start service</button>
              {!active.call_held&&!active.call_repeated&&<button className="sq-outline" disabled={busy||refreshing}
                onClick={()=>advance(row,"recall")}>Call again</button>}
              {!active.call_held&&<button className="sq-outline" disabled={busy||refreshing}
                onClick={()=>advance(row,"hold_call")}>Put on hold</button>}
              <button className="sq-outline" disabled={busy} onClick={()=>advance(row,"skip")}>Mark not present</button>
              <button className="sq-outline" disabled={busy} onClick={()=>advance(row,"cancel")}>Cancel call</button>
            </>:<button className="sq-primary" disabled={busy||refreshing} aria-describedby={guidanceId} onClick={()=>advance(row,"complete")}>Complete service</button>}
          </div>
          {active.status==="serving"&&<form className="sq-form" key={active.id+":"+active.version} onSubmit={event=>adjustEstimate(event,row)}>
            {active.expected_end&&<p>Current estimated finish: {formatTime(active.expected_end,tenant.timezone)}</p>}
            <label>Minutes still needed<input type="number" name="remaining" inputMode="numeric" min="1" max="1440" step="1"
              required disabled={busy||refreshing}/></label>
            <small>Updates the estimate, not the booked start. Protected appointments stay in place.</small>
            <button className="sq-outline" disabled={busy||refreshing}>Update finish estimate</button>
          </form>}
          {active.call_held&&destinations.length>0&&<form className="sq-form" onSubmit={event=>{
            event.preventDefault();
            const next=new FormData(event.currentTarget).get("destination");
            const destination=destinations.find(candidate=>candidate.id===next);
            if(destination)advance(row,"transfer_call",destination);
          }}>
            <label>Move held call to <select name="destination" required disabled={busy||refreshing}>
              <option value="">Choose an available counter</option>
              {destinations.map(candidate=><option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            </select></label>
            <button className="sq-outline" disabled={busy||refreshing}>Move call</button>
          </form>}</>:row.session_status==="open"&&row.next_token&&<>
            <p>Next: <strong>{tokenLabel(row.next_token.number)}</strong></p>
            <button className="sq-outline" aria-disabled={busy||refreshing} onClick={event=>find(row,event)}>Find walk-in reserves</button>
            {configured&&(!configured.counters.some(c=>c.id===row.id)||(!configured.slots.length&&!configured.auto_reserve_version)
              ?<p tabIndex={-1} id={guidancePrefix+"-review-"+row.id}>No eligible walk-in reserve for this counter right now.</p>
              :<form className="sq-form" onSubmit={event=>call(event,row)}>
                <h3 tabIndex={-1} id={guidancePrefix+"-review-"+row.id}>Review reserve for {tokenLabel(row.next_token.number)}</h3>
                {configured.slots.length?<label>Walk-in reserve <select name="reserve" required disabled={busy||refreshing}>
                  <option value="">Choose a reserve</option>
                  {configured.slots.map(slot=><option key={slot.id} value={slot.id}>
                    {slot.professional} / {formatTime(slot.starts_at,configured.timezone)}
                  </option>)}
                </select></label>:<p>Use an approved safe gap if one opens within 15 minutes.</p>}
                <button className="sq-primary" disabled={busy||refreshing}>Call {tokenLabel(row.next_token.number)}</button>
              </form>)}
          </>}
      </section>;
    })}
  </>;
}
