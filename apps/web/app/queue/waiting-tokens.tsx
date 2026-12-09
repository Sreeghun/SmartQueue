"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import { TicketPreview } from "./ticket-preview";

type Token = { id:string; token_number:number; status:string; version:number };
const rejoinReasons:Record<string,string>={
  already_rejoined:"Already rejoined once",
  disabled:"Rejoin is disabled for this business",
  window_expired:"The rejoin window ended",
  unknown_missed_time:"The original missed-call time is unknown",
  inactive_queue:"Only today’s open or paused queue can recover tickets",
};
type MissedToken = Token & {rejoin_block?:string|null};
type Options = { counters:{id:string;name:string}[]; slots:{id:string;professional:string;starts_at:string}[]; timezone:string };

export function WaitingTokens({session,tenant,laneId,businessDate,serviceName,dispatchAllowed,disabled,onExpired,onDispatched}:{
  session:Session; tenant:Tenant; laneId:string; businessDate:string; serviceName:string; dispatchAllowed:boolean; disabled:boolean;
  onExpired:()=>void; onDispatched:()=>void;
}){
  const path=`/queue/sessions/${encodeURIComponent(laneId)}/tokens`;
  const [open,setOpen]=useState(false);
  const [options,setOptions]=useState<Options|null>(null);
  const [parked,setParked]=useState<MissedToken[]|null>(null);
  const callAttempt=useRef<{command:string;key:string}|null>(null);
  const lanePath=`/queue/sessions/${encodeURIComponent(laneId)}`;
  const [tokens,setTokens]=useState<Token[]|null>(null);
  const [previewId,setPreviewId]=useState("");
  const [ticketRef,setTicketRef]=useState<{id:string;reference?:string;pending:boolean;failed:boolean}|null>(null);
  const previewRevision=useRef(0);
  const selected=tokens?.find(token=>token.id===previewId&&token.status==="waiting");
  const selectedRef=ticketRef?.id===previewId?ticketRef:null;

  async function showTicket(id:string){
    const version=++previewRevision.current;
    setPreviewId(id);setTicketRef({id,pending:true,failed:false});
    try{
      const response=await request<{reference?:string}>(apiBase,`${path}/${encodeURIComponent(id)}/reference`,{
        method:"POST",tenant:tenant.id,sessionRef:session.session_id,
      });
      if(version===previewRevision.current){
        const valid=typeof response.reference==="string"&&/^[A-Za-z0-9_-]{43}$/.test(response.reference);
        setTicketRef({id,reference:valid?response.reference:undefined,pending:false,failed:!valid});
      }
    }catch(e){
      if(version!==previewRevision.current)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setTicketRef({id,pending:false,failed:true});
    }
  }
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const attempt=useRef("");
  const working=useRef(false);
  const generation=useRef(0);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const version=++generation.current;
    try{
      const rows=await request<Token[]>(apiBase,path,{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(!signal?.aborted&&version===generation.current){setTokens(rows);setError("");}
    }catch(e){
      if(signal?.aborted||version!==generation.current)return;
      setTokens(null);setError(e instanceof Error?e.message:"Waiting tokens are unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }
  },[path,session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const initial=setTimeout(()=>void refresh(controller.signal),0);
    const poll=setInterval(()=>{if(!working.current)void refresh(controller.signal);},20000);
    return()=>{clearTimeout(initial);clearInterval(poll);controller.abort();invalidate();};
  },[open,refresh,invalidate]);

  async function change(token?:Token){
    if(disabled||working.current||tokens===null)return;
    if(token&&!window.confirm(`Cancel waiting token ${tokenLabel(token.token_number)}?`))return;
    working.current=true;invalidate();setBusy(true);setError("");setNotice("");
    try{
      const scope={sessionRef:session.session_id,tenant:tenant.id};
      if(token){
        await request<Token>(apiBase,`${path}/${encodeURIComponent(token.id)}/cancel`,
          {...scope,method:"PATCH",body:{expected_version:token.version}});
        setNotice(`Cancelled ${tokenLabel(token.token_number)}.`);
      }else{
        if(!attempt.current)attempt.current=crypto.randomUUID();
        const result=await request<Token>(apiBase,path,{...scope,method:"POST",key:attempt.current});
        attempt.current="";
        setNotice(`Issued waiting token ${tokenLabel(result.token_number)}.`);
      }
      await refresh();
    }catch(e){
      const detail=e instanceof Error?e.message:"The request could not be confirmed. Try again.";
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        else if([403,404,409].includes(e.status))await refresh();
      }
      setError(detail);
    }finally{working.current=false;setBusy(false);}
  }
  async function recover(token?:MissedToken,close=false){
    if(disabled||working.current||(token&&(close?token.rejoin_block==="inactive_queue":Boolean(token.rejoin_block))))return;
    if(token&&close&&!window.confirm(`Close missed ticket ${tokenLabel(token.token_number)}? It cannot rejoin afterward.`))return;
    working.current=true;invalidate();setBusy(true);setError("");setNotice("");
    const scope={sessionRef:session.session_id,tenant:tenant.id};
    try{
      if(token){
        await request(apiBase,`${path}/${encodeURIComponent(token.id)}/${close?"close-missed":"rejoin"}`,{
          ...scope,method:"PATCH",body:{expected_version:token.version},
        });
        setNotice(close?`Missed ticket ${tokenLabel(token.token_number)} closed.`:`${tokenLabel(token.token_number)} rejoined at the back of the queue.`);
        await refresh();
      }
      setParked(await request<MissedToken[]>(apiBase,`${lanePath}/skipped-tokens`,scope));
    }catch(e){
      setParked(null);
      setError(e instanceof Error?e.message:"Skipped tokens are unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }finally{working.current=false;setBusy(false);}
  }

  async function loadDispatch(){
    if(!dispatchAllowed||disabled||working.current)return;
    working.current=true;setBusy(true);setError("");setOptions(null);
    try{
      setOptions(await request<Options>(apiBase,`${lanePath}/dispatch-options`,{
        sessionRef:session.session_id,tenant:tenant.id,
      }));
    }catch(e){
      setError(e instanceof Error?e.message:"Counter options are unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }finally{working.current=false;setBusy(false);}
  }

  async function call(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const token=tokens?.[0];
    if(!token||!options||!dispatchAllowed||disabled||working.current)return;
    const form=new FormData(event.currentTarget);
    const counter=options.counters.find(row=>row.id===form.get("counter"));
    const slot=options.slots.find(row=>row.id===form.get("reserve"));
    if(!counter||!slot)return;
    const body={counter_id:counter.id,slot_id:slot.id,expected_token_id:token.id,expected_version:token.version};
    const command=JSON.stringify(body);
    if(callAttempt.current?.command!==command)callAttempt.current={command,key:crypto.randomUUID()};
    working.current=true;invalidate();setBusy(true);setError("");setNotice("");
    try{
      const booking=await request<{token_number:number}>(apiBase,`${lanePath}/call-next`,{
        sessionRef:session.session_id,tenant:tenant.id,method:"POST",key:callAttempt.current.key,body,
      });
      callAttempt.current=null;setOptions(null);
      await refresh();onDispatched();
      setNotice(`${tokenLabel(booking.token_number)} called to ${counter.name}.`);
    }catch(e){
      const detail=e instanceof Error?e.message:"The call could not be confirmed. Try again.";
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        if([403,404,409].includes(e.status)){setOptions(null);await refresh();}
      }
      setError(detail);
    }finally{working.current=false;setBusy(false);}
  }
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Waiting tokens for {serviceName}</summary>
    <p>Issuing a token adds someone to the waitlist without taking a slot. Calling the next token requires an assigned counter and a walk-in reserve.</p>
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {notice&&<p className="sq-positive" role="status">{notice}</p>}
    {open&&tokens===null&&!error&&<p role="status">Loading waiting tokens.</p>}
    {tokens?.length===0&&<p>No waiting tokens.</p>}
    {tokens&&tokens.length>0&&<ol>{tokens.map(token=><li key={token.id}>
      <strong>{tokenLabel(token.token_number)}</strong>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy} aria-label={`Cancel ${tokenLabel(token.token_number)}`}
        onClick={()=>void change(token)}>Cancel</button>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy} onClick={()=>void showTicket(token.id)}
        aria-label={`Preview ticket ${tokenLabel(token.token_number)}`}>Preview ticket</button>
    </li>)}</ol>}
    {selected&&<TicketPreview label={tokenLabel(selected.token_number)} businessDate={businessDate}
      reference={selectedRef?.reference} referencePending={selectedRef?.pending??false}
      referenceFailed={selectedRef?.failed??false}
      onClose={()=>{previewRevision.current++;setPreviewId("");setTicketRef(null);}}/>}
    <div className="sq-actions">
      <button type="button" className="sq-primary" disabled={disabled||busy||tokens===null}
        onClick={()=>void change()}>{busy?"Saving.":"Issue general walk-in token"}</button>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh waiting tokens</button>
    </div>
    <div className="sq-actions"><button type="button" className="sq-outline" disabled={disabled||busy}
      onClick={()=>void recover()}>Find missed calls</button></div>
    {parked&&(!parked.length?<p>No missed tickets.</p>:<ul>{parked.map(token=><li key={token.id}>
      <strong>{tokenLabel(token.token_number)}</strong>{" "}
      {token.rejoin_block&&<p>{rejoinReasons[token.rejoin_block]??"This ticket can’t rejoin"}</p>}
      <button type="button" className="sq-outline" disabled={disabled||busy||Boolean(token.rejoin_block)}
        onClick={()=>void recover(token)}>Rejoin {tokenLabel(token.token_number)} at back</button>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy||token.rejoin_block==="inactive_queue"}
        onClick={()=>void recover(token,true)}>Close missed ticket {tokenLabel(token.token_number)}</button>
    </li>)}</ul>)}
    {dispatchAllowed&&!!tokens?.length&&<>
      <button type="button" className="sq-outline" disabled={disabled||busy} onClick={()=>void loadDispatch()}>
        Find available counters
      </button>
      {options&&(!options.counters.length?<p>No free counter assigned to you for this service.</p>
        :!options.slots.length?<p>No available walk-in reserves for this service today. Appointment slots stay protected.</p>
        :<form className="sq-form" onSubmit={call}>
          <label>Assigned counter <select name="counter" required disabled={disabled||busy}>
            <option value="">Choose a counter</option>
            {options.counters.map(counter=><option key={counter.id} value={counter.id}>{counter.name}</option>)}
          </select></label>
          <label>Walk-in reserve <select name="reserve" required disabled={disabled||busy}>
            <option value="">Choose a walk-in reserve</option>
            {options.slots.map(slot=><option key={slot.id} value={slot.id}>
              {slot.professional} / {formatTime(slot.starts_at,options.timezone)}
            </option>)}
          </select></label>
          <button className="sq-primary" disabled={disabled||busy}>Call next: {tokenLabel(tokens[0].token_number)}</button>
        </form>)}
    </>}
  </details>;
}
