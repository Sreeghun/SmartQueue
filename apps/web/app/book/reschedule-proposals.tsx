"use client";

import {useEffect,useEffectEvent,useLayoutEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,formatTime,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session,Slot} from "../../lib/schedule-api";
import {readSingleBookingReceipt} from "./single-booking-confirmation";
import styles from "./reschedule-proposals.module.css";

type Proposal={id:string;booking_id:string;current:Slot;replacement:Slot;expires_at:string;status:string};
type Attempt={proposal:Proposal;key:string;risk:boolean;dependentId:string};
const endpoint="/schedule/reschedule-proposals";
const labels:Record<string,string>={pending:"Awaiting your decision",accepted:"Accepted",declined:"Declined",expired:"Expired",superseded:"Booking changed"};
const at=(slot:Slot)=>formatTime(slot.starts_at,slot.timezone);

function sameProposal(expected:Proposal,received:Proposal|undefined|null):boolean {
  return Boolean(received&&received.id===expected.id&&received.booking_id===expected.booking_id&&
    received.current?.id===expected.current.id&&received.current?.tenant_id===expected.current.tenant_id&&
    received.replacement?.id===expected.replacement.id&&received.replacement?.tenant_id===expected.replacement.tenant_id&&
    Date.parse(received.expires_at)===Date.parse(expected.expires_at));
}

export function RescheduleProposals({session,bookings,onExpired,onAccepted}:{
  session:Session;bookings:Booking[];onExpired:()=>void;onAccepted:(booking:Booking,previousId:string)=>void;
}){
  const [items,setItems]=useState<Proposal[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState("");
  const [emptyAfterReview,setEmptyAfterReview]=useState(false);
  const [risk,setRisk]=useState(false);
  const [needsRisk,setNeedsRisk]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [loadError,setLoadError]=useState("");
  const [reload,setReload]=useState(0);
  const [clock,setClock]=useState(0);
  const [uncertain,setUncertain]=useState<Attempt|null>(null);
  const [uncertainDecline,setUncertainDecline]=useState<Proposal|null>(null);
  const feedback=useRef<HTMLDivElement>(null);
  const refreshButton=useRef<HTMLButtonElement>(null);
  const riskControl=useRef<HTMLInputElement>(null);
  const acceptControl=useRef<HTMLButtonElement>(null);
  const backControl=useRef<HTMLButtonElement>(null);
  const declineControl=useRef<HTMLButtonElement>(null);
  const restoreRefreshFocus=useRef(false);
  const needsFocus=useRef<HTMLElement|null>(null);
  const operation=useRef<AbortController|null>(null);
  const read=useRef<AbortController|null>(null);
  const retry=useRef<Attempt|null>(null);
  const expireRead=useEffectEvent(()=>onExpired());
  const reconcileOpenReview=useEffectEvent((next:Proposal[],now:number)=>{
    if(next.length)setEmptyAfterReview(false);
    if(!review||next.some(item=>item.id===review&&item.status==="pending"&&Date.parse(item.expires_at)>now))return;
    const focused=document.activeElement;
    restoreRefreshFocus.current=focused!==null&&(focused===riskControl.current||focused===acceptControl.current||
      focused===backControl.current||focused===declineControl.current);
    if(!next.length)setEmptyAfterReview(true);
    setReview("");setRisk(false);setNeedsRisk("");
  });
  const sessionRef=session.session_id;

  useEffect(()=>()=>operation.current?.abort(),[]);
  useEffect(()=>{
    if(busy||uncertainDecline)return;
    const controller=new AbortController();
    read.current=controller;
    async function load(){
      try{
        const next=await request<Proposal[]>(apiBase,endpoint,{sessionRef,signal:controller.signal});
        if(!controller.signal.aborted){
          const now=Date.now();
          reconcileOpenReview(next,now);
          setItems(next);setClock(now);setLoadError("");
        }
      }catch(cause){
        if(controller.signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401){expireRead();return;}
        const focused=document.activeElement;
        restoreRefreshFocus.current=focused!==null&&(focused===riskControl.current||focused===acceptControl.current);
        setLoadError(cause instanceof Error?cause.message:"Could not load proposed changes.");
        setReview("");setRisk(false);
      }
    }
    void load();
    const timer=setInterval(()=>void load(),20000);
    return()=>{clearInterval(timer);controller.abort();};
  },[busy,reload,sessionRef,uncertainDecline]);

  useLayoutEffect(()=>{
    if(!restoreRefreshFocus.current)return;
    restoreRefreshFocus.current=false;
    // Only replace focus lost when a refresh removes the open review.
    if(document.activeElement===document.body)refreshButton.current?.focus();
  },[loadError,review]);

  useEffect(()=>{
    if(!busy&&needsFocus.current){
      const origin=needsFocus.current;
      needsFocus.current=null;
      // A result should not pull someone away from a control they moved to while waiting.
      if(document.activeElement===origin||document.activeElement===document.body)feedback.current?.focus();
    }
  },[busy]);

  function checkDecline(){
    if(!uncertainDecline||operation.current)return;
    const origin=document.activeElement as HTMLElement;
    const proposal=uncertainDecline;
    const controller=new AbortController();
    operation.current=controller;
    setBusy(true);setError("");setNotice("");
    void (async()=>{
      try{
        const next=await request<Proposal[]>(apiBase,endpoint,{sessionRef,signal:controller.signal});
        if(controller.signal.aborted)return;
        const observed=Array.isArray(next)?next.find(item=>sameProposal(proposal,item)):undefined;
        if(!observed||!Object.hasOwn(labels,observed.status)){
          setError("The decision is still unverified. No new decision was sent.");
          return;
        }
        setItems(old=>old?.map(item=>item.id===proposal.id?{...item,status:observed.status}:item)??null);
        setClock(Date.now());setLoadError("");setUncertainDecline(null);
        if(observed.status==="declined")setNotice("Proposal declined. Your current appointment stays booked.");
        else if(observed.status==="pending"&&Date.parse(observed.expires_at)>Date.now())
          setNotice("No decision is recorded yet. Review the proposed time before deciding again.");
        else setNotice("This proposal is no longer pending. Check My appointments for your current booking.");
      }catch(cause){
        if(controller.signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
        setError("Could not check the decision. No new decision was sent.");
      }finally{
        if(operation.current===controller)operation.current=null;
        if(!controller.signal.aborted){needsFocus.current=origin;setBusy(false);}
      }
    })();
  }

  const deadlineRisk=(proposal:Proposal)=>{
    const deadline=bookings.find(booking=>booking.id===proposal.booking_id)?.deadline;
    return needsRisk===proposal.id||Boolean(deadline&&Date.parse(proposal.replacement.upper_finish)>Date.parse(deadline));
  };

  function decide(proposal:Proposal,accept:boolean,replay=false){
    if(operation.current||uncertainDecline||(!replay&&loadError))return;
    const previous=retry.current;
    if(replay){if(!accept||previous?.proposal.id!==proposal.id)return;}
    else if(previous||proposal.status!=="pending"||Date.parse(proposal.expires_at)<=Date.now()
      ||(accept&&(review!==proposal.id||(deadlineRisk(proposal)&&!risk))))return;

    const origin=document.activeElement as HTMLElement;
    const attempt=accept?(previous??{proposal,key:crypto.randomUUID(),risk,
      dependentId:bookings.find(booking=>booking.id===proposal.booking_id)?.dependent?.id??""}):null;
    const controller=new AbortController();
    operation.current=controller;
    read.current?.abort();
    retry.current=attempt;
    setBusy(true);setNotice("");setError("");
    void (async()=>{
      const path=endpoint+"/"+encodeURIComponent(proposal.id);
      const options={method:"POST",sessionRef,signal:controller.signal};
      try{
        if(attempt){
          const payload=await request<unknown>(apiBase,path+"/accept",{...options,key:attempt.key,body:{accept_risk:attempt.risk}});
          if(controller.signal.aborted)return;
          const updated=readSingleBookingReceipt(payload,attempt.proposal.replacement,attempt.dependentId);
          if(!updated||updated.id===attempt.proposal.booking_id)throw new Error("Unverified acceptance response");
          setItems(old=>old?.map(item=>item.id===proposal.id?{...item,status:"accepted"}:item)??null);
          needsFocus.current=origin;
          setNotice("Appointment changed. Your new reference is "+tokenLabel(updated.token_number)+".");
          onAccepted(updated,proposal.booking_id);
        }else{
          const updated=await request<Proposal>(apiBase,path+"/decline",{...options,body:{}});
          if(controller.signal.aborted)return;
          if(!sameProposal(proposal,updated)||updated.status!=="declined")throw new Error("Unverified decline response");
          needsFocus.current=origin;
          setItems(old=>old?.map(item=>item.id===proposal.id?{...item,status:"declined"}:item)??null);
          setNotice("Proposal declined. Your current appointment stays booked.");
        }
        retry.current=null;setReview("");setRisk(false);setNeedsRisk("");setUncertain(null);
      }catch(cause){
        if(controller.signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
        const definitive=cause instanceof ApiFailure&&cause.status<500&&![408,429].includes(cause.status);
        if(!attempt&&!definitive){
          needsFocus.current=origin;
          setUncertainDecline(proposal);setReview("");setRisk(false);
          setError("The server did not confirm the decline. Check the decision without sending it again.");
          return;
        }
        if(attempt&&!definitive){
          needsFocus.current=origin;
          setUncertain(attempt);setReview("");
          setError("The change isn’t confirmed. Retrying sends the same decision.");
          return;
        }
        retry.current=null;setUncertain(null);
        if(cause instanceof ApiFailure&&cause.code==="DEADLINE_RISK"){setReview(proposal.id);setNeedsRisk(proposal.id);setRisk(false);}
        else{setReview("");setRisk(false);}
        needsFocus.current=origin;
        setError(cause instanceof Error?cause.message:"Could not update the proposed appointment.");
      }finally{
        if(operation.current===controller)operation.current=null;
        if(!controller.signal.aborted)setBusy(false);
      }
    })();
  }

  if(!items?.length&&!emptyAfterReview&&!loadError&&!notice&&!uncertain&&!uncertainDecline)return null;
  return <section className="sq-section" aria-labelledby="proposed-appointment-heading">
    <div className={"sq-section-head "+styles.heading}><h2 id="proposed-appointment-heading">Proposed appointment changes</h2>
      <button ref={refreshButton} type="button" className="sq-outline" disabled={busy||!!uncertainDecline} onClick={()=>setReload(n=>n+1)}>Refresh proposed changes</button></div>
    <p>Your current appointment stays booked unless you accept a new time.</p>
    {loadError&&<p role="alert" className="sq-error">{loadError} Refresh proposed changes to review current options.</p>}
    {emptyAfterReview&&!loadError&&<p role="status">The proposed change is no longer available.</p>}
    {(error||notice||uncertain||uncertainDecline)&&<div ref={feedback} className={styles.feedback} tabIndex={-1} role="group"
      aria-label="Proposal decision result" aria-describedby={error||notice?"proposal-decision-message":undefined}>
      {error&&<p id="proposal-decision-message" role="alert" className="sq-error">{error}</p>}
      {notice&&<p id="proposal-decision-message" role="status" className="sq-positive">{notice}</p>}
      {uncertainDecline&&<button type="button" className="sq-outline" disabled={busy} onClick={checkDecline}>Check decline status</button>}
      {uncertain&&<button type="button" className="sq-outline" disabled={busy} onClick={()=>decide(uncertain.proposal,true,true)}>Retry change</button>}
    </div>}
    <div className={"sq-list "+styles.list}>{items?.map(proposal=>{
      const status=proposal.status==="pending"&&Date.parse(proposal.expires_at)<=clock?"expired":proposal.status;
      const reviewing=review===proposal.id;
      return <article className={styles.row} key={proposal.id}><div className={styles.content}>
        <p className="sq-kicker">{uncertainDecline?.id===proposal.id?"Decision unconfirmed":labels[status]??"No longer available"}</p>
        <h3>{proposal.current.business} · {proposal.current.service}</h3>
        <p>Current: {at(proposal.current)} · {proposal.current.professional}{proposal.current.branch_name?" · "+proposal.current.branch_name:""}</p>
        <p>Proposed: {at(proposal.replacement)} · {proposal.replacement.professional}{proposal.replacement.branch_name?" · "+proposal.replacement.branch_name:""}</p>
        {status==="pending"&&<p>Respond by {formatTime(proposal.expires_at,proposal.replacement.timezone)}. The new time is not held.</p>}
        {reviewing&&status==="pending"&&<div>
          <p>Accepting replaces your current time only if the new appointment can be confirmed.</p>
          {deadlineRisk(proposal)&&<label className="sq-check"><input ref={riskControl} type="checkbox" checked={risk} disabled={busy} onChange={e=>setRisk(e.target.checked)}/> I accept that this appointment may finish after my deadline.</label>}
        </div>}
      </div>{status==="pending"&&<div className={"sq-actions "+styles.actions}>
        <button ref={reviewing?backControl:undefined} type="button" className="sq-outline" aria-expanded={reviewing} disabled={busy||!!uncertain||!!uncertainDecline||!!loadError}
          onClick={()=>{setReview(reviewing?"":proposal.id);setRisk(false);}}>{reviewing?"Back without deciding":"Review proposed time"}</button>
        {reviewing&&<button ref={acceptControl} type="button" className="sq-primary" disabled={busy||!!uncertain||!!uncertainDecline||!!loadError||(deadlineRisk(proposal)&&!risk)} onClick={()=>decide(proposal,true)}>Accept new time</button>}
        <button ref={reviewing?declineControl:undefined} type="button" className="sq-outline" disabled={busy||!!uncertain||!!uncertainDecline||!!loadError} onClick={()=>decide(proposal,false)}>Decline and keep current appointment</button>
      </div>}</article>;
    })}</div>
  </section>;
}
