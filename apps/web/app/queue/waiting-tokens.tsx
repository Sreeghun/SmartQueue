"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import { TicketPreview } from "./ticket-preview";
import { AutoWalkInWindow } from "./auto-walk-in-window";
import { ClosedTicketHistory } from "./closed-ticket-history";
import styles from "./ticket-action.module.css";

type Token = { id:string; token_number:number; status:string; version:number; priority_pending?:boolean; priority_bypassed?:boolean; priority_wait_guard?:"long_wait"|"wait_unknown" };
type PriorityReview = {head:Token; target:Token};
type TicketReview = Pick<Token,"id"|"token_number"|"version"> & {action:"close-missed"|"cancel-waiting"};
const rejoinReasons:Record<string,string>={
  already_rejoined:"Already rejoined once",
  disabled:"Rejoin is disabled for this business",
  window_expired:"The rejoin window ended",
  unknown_missed_time:"The original missed-call time is unknown",
  inactive_queue:"Only today’s open or paused queue can recover tickets",
};
type MissedToken = Token & {rejoin_block?:string|null};
type Options = { counters:{id:string;name:string}[]; slots:{id:string;professional:string;starts_at:string}[]; timezone:string; auto_reserve_version?:number|null };

export function WaitingTokens({session,tenant,laneId,businessDate,serviceName,dispatchAllowed,disabled,onExpired,onDispatched}:{
  session:Session; tenant:Tenant; laneId:string; businessDate:string; serviceName:string; dispatchAllowed:boolean; disabled:boolean;
  onExpired:()=>void; onDispatched:()=>void;
}){
  const path=`/queue/sessions/${encodeURIComponent(laneId)}/tokens`;
  const [open,setOpen]=useState(false);
  const [options,setOptions]=useState<Options|null>(null);
  const [parked,setParked]=useState<MissedToken[]|null>(null);
  const [review,setReview]=useState<TicketReview|null>(null);
  const reviewTitle=useId(),reviewDescription=useId();
  const reviewDialog=useRef<HTMLDialogElement>(null);
  const keepTicket=useRef<HTMLButtonElement>(null);
  const reviewOpener=useRef<HTMLButtonElement|null>(null);
  const missedButton=useRef<HTMLButtonElement>(null);
  const refreshButton=useRef<HTMLButtonElement>(null);
  const waitingSummary=useRef<HTMLElement>(null);
  const callAttempt=useRef<{command:string;key:string}|null>(null);
  const lanePath=`/queue/sessions/${encodeURIComponent(laneId)}`;
  const [tokens,setTokens]=useState<Token[]|null>(null);
  const closingMissed=review?.action==="close-missed";
  const currentTicket=review&&(closingMissed
    ?parked?.find(token=>token.id===review.id&&token.version===review.version&&token.rejoin_block!=="inactive_queue")
    :tokens?.find(token=>token.id===review.id&&token.version===review.version&&token.status==="waiting"));

  useEffect(()=>{
    if(!review)return;
    const dialog=reviewDialog.current;
    if(dialog&&!dialog.open){
      dialog.showModal();
      keepTicket.current?.focus();
    }
  },[review]);

  function focusAfterReview(action:TicketReview["action"],opener?:HTMLButtonElement|null){
    requestAnimationFrame(()=>{
      const fallback=action==="close-missed"?missedButton.current:refreshButton.current;
      if(opener?.isConnected&&!opener.disabled)opener.focus();
      else if(fallback&&!fallback.disabled)fallback.focus();
      else waitingSummary.current?.focus();
    });
  }

  function openReview(action:TicketReview["action"],token:Token,opener:HTMLButtonElement){
    reviewOpener.current=opener;
    setReview({action,id:token.id,token_number:token.token_number,version:token.version});
  }

  function dismissReview(restore:boolean){
    const opener=reviewOpener.current;
    reviewDialog.current?.close();
    setReview(null);
    reviewOpener.current=null;
    if(restore&&review)focusAfterReview(review.action,opener);
  }
  const [previewId,setPreviewId]=useState("");
  const [priorityReview,setPriorityReview]=useState<PriorityReview|null>(null);
  const canReviewPriority=dispatchAllowed&&(tenant.role==="owner"||tenant.role==="manager");
  const head=tokens?.[0];
  const priorityAllowed=canReviewPriority&&head?.priority_pending===false&&head?.priority_bypassed===false&&
    !head.priority_wait_guard&&(tokens?.length??0)>1;
  const currentPriority=priorityAllowed&&priorityReview&&head?.id===priorityReview.head.id&&
    head.version===priorityReview.head.version&&tokens?.some(t=>t.id===priorityReview.target.id&&
      t.version===priorityReview.target.version&&t.status==="waiting")?priorityReview:null;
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

  async function confirmReview(){
    if(!review||!currentTicket||disabled||working.current)return;
    const {action}=review;
    dismissReview(false);
    if(action==="close-missed")await recover(currentTicket,true);
    else await change(currentTicket);
    focusAfterReview(action);
  }

  async function promote(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!currentPriority||disabled||working.current)return;
    const {head:prior,target}=currentPriority;
    const reason=new FormData(event.currentTarget).get("reason");
    if(reason!=="accessibility_support"&&reason!=="service_recovery")return;
    if(!window.confirm("Call "+tokenLabel(target.token_number)+" next? "+tokenLabel(prior.token_number)+
      " cannot be passed over again. Appointments are not affected."))return;
    working.current=true;invalidate();setBusy(true);setError("");setNotice("");
    try{
      await request<Token>(apiBase,path+"/"+encodeURIComponent(target.id)+"/priority",{
        method:"PATCH",tenant:tenant.id,sessionRef:session.session_id,
        body:{reason,expected_version:target.version,expected_head_id:prior.id,expected_head_version:prior.version},
      });
      setPriorityReview(null);setOptions(null);
      await refresh();onDispatched();
      setNotice(tokenLabel(target.token_number)+" is next when a walk-in reserve is available.");
    }catch(e){
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      if(e instanceof ApiFailure&&[403,404,409].includes(e.status)){setPriorityReview(null);setOptions(null);await refresh();}
      setError(e instanceof Error?e.message:"Priority could not be confirmed. Refresh the waiting list.");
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
    const autoVersion=!options.slots.length?options.auto_reserve_version:null;
    if(!counter||(!slot&&!autoVersion))return;
    const body={counter_id:counter.id,expected_token_id:token.id,expected_version:token.version,
      ...(slot?{slot_id:slot.id}:{auto_reserve_version:autoVersion})};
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
    <summary ref={waitingSummary}>Waiting tokens for {serviceName}</summary>
    <p>Issuing a token adds someone to the waitlist without taking a slot. Calling the next token requires an assigned counter and a walk-in reserve.</p>
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {notice&&<p className="sq-positive" role="status">{notice}</p>}
    {open&&tokens===null&&!error&&<p role="status">Loading waiting tokens.</p>}
    {tokens?.length===0&&<p>No waiting tokens.</p>}
    {tokens&&tokens.length>0&&<ol>{tokens.map(token=><li key={token.id}>
      <strong>{tokenLabel(token.token_number)}</strong>{" "}{token.priority_pending&&<small>Priority next </small>}
      <button type="button" className="sq-outline" disabled={disabled||busy} aria-label={`Cancel ${tokenLabel(token.token_number)}`}
        onClick={event=>openReview("cancel-waiting",token,event.currentTarget)}>Cancel</button>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy} onClick={()=>void showTicket(token.id)}
        aria-label={`Preview ticket ${tokenLabel(token.token_number)}`}>Preview ticket</button>
    </li>)}</ol>}
    {canReviewPriority&&head?.priority_pending&&<p>One priority ticket is already next.</p>}
    {canReviewPriority&&head?.priority_bypassed&&!head.priority_pending&&<p>The first ticket has already been passed over and is protected.</p>}
    {dispatchAllowed&&head?.priority_wait_guard==="long_wait"&&<p>The next walk-in has waited at least 30 minutes and can’t be passed over.</p>}
    {dispatchAllowed&&head?.priority_wait_guard==="wait_unknown"&&<p>The next walk-in’s current wait is unknown, so it can’t be passed over.</p>}
    {priorityAllowed&&<form className="sq-form" onSubmit={promote}>
      <label>Priority ticket<select value={currentPriority?.target.id??""} disabled={disabled||busy} onChange={event=>{
        const target=tokens?.find(t=>t.id===event.target.value);
        setPriorityReview(head&&target&&target.id!==head.id?{head,target}:null);
      }}>
        <option value="">Choose a later ticket</option>
        {tokens?.slice(1).map(token=><option key={token.id} value={token.id}>{tokenLabel(token.token_number)}</option>)}
      </select></label>
      {priorityReview&&!currentPriority&&<p role="status">The queue changed. Select the ticket again.</p>}
      <label>Priority reason<select name="reason" defaultValue="" required disabled={disabled||busy}>
        <option value="">Choose a reason</option><option value="accessibility_support">Accessibility support</option>
        <option value="service_recovery">Service recovery</option>
      </select></label>
      <small>Staff must confirm. This does not use an appointment slot.</small>
      <button type="submit" className="sq-outline" disabled={disabled||busy||!currentPriority}>Review priority</button>
    </form>}
    {selected&&<TicketPreview label={tokenLabel(selected.token_number)} businessDate={businessDate}
      reference={selectedRef?.reference} referencePending={selectedRef?.pending??false}
      referenceFailed={selectedRef?.failed??false}
      onClose={()=>{previewRevision.current++;setPreviewId("");setTicketRef(null);}}/>}
    <div className="sq-actions">
      <button type="button" className="sq-primary" disabled={disabled||busy||tokens===null}
        onClick={()=>void change()}>{busy?"Saving.":"Issue general walk-in token"}</button>
      <button ref={refreshButton} type="button" className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh waiting tokens</button>
    </div>
    <div className="sq-actions"><button ref={missedButton} type="button" className="sq-outline" disabled={disabled||busy}
      onClick={()=>void recover()}>Find missed calls</button></div>
    {parked&&(!parked.length?<p>No missed tickets.</p>:<ul>{parked.map(token=><li key={token.id}>
      <strong>{tokenLabel(token.token_number)}</strong>{" "}
      {token.rejoin_block&&<p>{rejoinReasons[token.rejoin_block]??"This ticket can’t rejoin"}</p>}
      <button type="button" className="sq-outline" disabled={disabled||busy||Boolean(token.rejoin_block)}
        onClick={()=>void recover(token)}>Rejoin {tokenLabel(token.token_number)} at back</button>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy||token.rejoin_block==="inactive_queue"}
        onClick={event=>openReview("close-missed",token,event.currentTarget)}>Close missed ticket {tokenLabel(token.token_number)}</button>
    </li>)}</ul>)}
    {open&&<ClosedTicketHistory session={session} tenant={tenant} laneId={laneId}
      businessDate={businessDate} onExpired={onExpired}/>}
    {review&&<dialog ref={reviewDialog} className={styles.dialog}
      aria-labelledby={reviewTitle} aria-describedby={reviewDescription}
      onCancel={event=>{event.preventDefault();dismissReview(true);}}>
      <p className={styles.eyebrow}>Queue Command · {closingMissed?"Missed calls":"Waiting line"}</p>
      <h2 id={reviewTitle}>{closingMissed?"Close missed ticket":"Cancel waiting ticket"} <span>{tokenLabel(review.token_number)}?</span></h2>
      <p id={reviewDescription}>{closingMissed
        ?"The customer won’t be able to rejoin with this ticket. Appointments aren’t affected."
        :"This removes only this ticket from the waiting line. Other tickets and appointments aren’t affected."}</p>
      {(!currentTicket||disabled)&&<p role="status">This ticket or queue changed. Close this review and refresh the list.</p>}
      <div className="sq-actions">
        <button ref={keepTicket} type="button" className="sq-outline" onClick={()=>dismissReview(true)}>Keep ticket</button>
        <button type="button" className="sq-primary" disabled={disabled||busy||!currentTicket}
          onClick={()=>void confirmReview()}>{closingMissed?"Close ticket":"Cancel ticket"}</button>
      </div>
    </dialog>}
    {(tenant.role==="owner"||tenant.role==="manager")&&<AutoWalkInWindow session={session} tenant={tenant}
      laneId={laneId} canApprove={dispatchAllowed&&!disabled} onExpired={onExpired} onChanged={()=>setOptions(null)}/>}
    {dispatchAllowed&&!!tokens?.length&&<>
      <button type="button" className="sq-outline" disabled={disabled||busy} onClick={()=>void loadDispatch()}>
        Find available counters
      </button>
      {options&&(!options.counters.length?<p>No free counter assigned to you for this service.</p>
        :!options.slots.length&&!options.auto_reserve_version?<p>No available walk-in reserves for this service today. Appointment slots stay protected.</p>
        :<form className="sq-form" onSubmit={call}>
          <label>Assigned counter <select name="counter" required disabled={disabled||busy}>
            <option value="">Choose a counter</option>
            {options.counters.map(counter=><option key={counter.id} value={counter.id}>{counter.name}</option>)}
          </select></label>
          {options.slots.length?<label>Walk-in reserve <select name="reserve" required disabled={disabled||busy}>
            <option value="">Choose a walk-in reserve</option>
            {options.slots.map(slot=><option key={slot.id} value={slot.id}>
              {slot.professional} / {formatTime(slot.starts_at,options.timezone)}
            </option>)}
          </select></label>:<p>Use an approved safe gap if one opens within 15 minutes.</p>}
          <button className="sq-primary" disabled={disabled||busy}>Call next: {tokenLabel(tokens[0].token_number)}</button>
        </form>)}
    </>}
  </details>;
}
