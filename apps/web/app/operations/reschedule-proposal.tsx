"use client";
import styles from "./reschedule-proposal.module.css";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,catalogDayPath,formatTime,localDate,request,serviceKey,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session,Slot} from "../../lib/schedule-api";
import {CalendarSelectionPreview} from "./calendar-selection";
import {currentCalendarCandidate} from "./calendar-selection-model";
import type {CalendarSelection} from "./calendar-selection-model";
import {replacementMatchesRecovery,recoveryDay} from "./recovery-proposal-selection";
import type {RecoveryProposalSelection} from "./recovery-proposal-selection";

type Proposal={id:string;booking_id:string;current:Slot;replacement:Slot;expires_at:string;status:string};

export function RescheduleProposalAction({booking,tenant,session,disabled,onExpired,recovery,onRecoveryClose}:{
  booking:Booking;tenant:string;session:Session;disabled:boolean;onExpired:()=>void;
  recovery?:RecoveryProposalSelection|null;onRecoveryClose?:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [sent,setSent]=useState("");
  const opener=useRef<HTMLButtonElement>(null);
  const close=()=>{
    const returnToOpener=open&&!recovery;
    setOpen(false);
    onRecoveryClose?.();
    if(returnToOpener)requestAnimationFrame(()=>{
      if(document.activeElement===document.body)opener.current?.focus();
    });
  };
  return <>
    <button ref={opener} type="button" className="sq-outline" disabled={disabled||Boolean(recovery)} onClick={()=>{setSent("");setOpen(true);}}>
      Propose a new time
    </button>
    {sent&&<p role="status" className="sq-positive">{sent}</p>}
    {(open||recovery)&&<ProposalDialog key={JSON.stringify([tenant,session.session_id,booking.id,booking.version,recovery?.slotId,recovery?.receivedAt])} booking={booking} tenant={tenant} session={session}
      recovery={recovery} disabled={disabled} onClose={close} onExpired={onExpired} onSent={result=>{
        close();
        setSent("Proposal sent for "+formatTime(result.replacement.starts_at,result.replacement.timezone)+
          ". The original booking stays confirmed until the customer accepts.");
      }}/>}
  </>;
}

export function ProposalDialog({booking,tenant,session,onClose,onExpired,onSent,recovery,disabled,calendarMove=false,invalidated=false}:{
  booking:Booking;tenant:string;session:Session;onClose:()=>void;onExpired:()=>void;onSent:(proposal:Proposal)=>void;
  recovery?:RecoveryProposalSelection|null;disabled:boolean;calendarMove?:boolean;invalidated?:boolean;
}){
  const current=booking.slot;
  const [today]=useState(()=>localDate(new Date().toISOString(),current.timezone));
  const [day,setDay]=useState(()=>recovery?.day??localDate(current.starts_at,current.timezone));
  const [expired,setExpired]=useState(()=>Boolean(recovery&&recovery.expiresAt<=Date.now()));
  const [selection,setSelection]=useState<CalendarSelection|null>(null);
  const [snapshot,setSnapshot]=useState<{day:string;revision:number;slots:Slot[];error:string}|null>(null);
  const [revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const modal=useRef<HTMLDialogElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const write=useRef<AbortController|null>(null);
  const blocked=useRef(disabled||invalidated);
  const recoveryNotice=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{blocked.current=disabled||invalidated;},[disabled,invalidated]);
  useLayoutEffect(()=>{
    if(!invalidated)return;
    const active=document.activeElement;
    if(active===document.body||active===modal.current||active?.matches(":disabled"))
      recoveryNotice.current?.focus({preventScroll:true});
  },[invalidated]);
  const idempotency=useRef<{signature:string;key:string}|null>(null);
  const originalId=current.id;
  const service=serviceKey(current);
  const serviceText=Array.from(current.service).slice(0,80).join("");
  useEffect(()=>{
    const dialog=modal.current;
    dialog?.showModal();
    return()=>{dialog?.close();write.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!recovery)return;
    const timer=setTimeout(()=>{setExpired(true);setSelection(null);},Math.max(0,recovery.expiresAt-Date.now()));
    return()=>clearTimeout(timer);
  },[recovery]);
  useEffect(()=>{
    if(!day||day<today||expired||invalidated)return;
    const controller=new AbortController();
    const path=catalogDayPath(tenant,day)+"&"+new URLSearchParams({service:serviceText});
    const timer=window.setTimeout(()=>{
      controller.abort();
      setSnapshot({day,revision,slots:[],error:"Replacement times took too long to load. Retry availability to check again."});
    },10000);
    void request<Slot[]>(apiBase,path,{signal:controller.signal}).then(rows=>{
      if(controller.signal.aborted)return;
      setSnapshot({day,revision,error:"",slots:rows.filter(slot=>slot.tenant_id===tenant&&slot.id!==originalId&&
        slot.allocation==="appointment"&&slot.published===true&&slot.available===true&&serviceKey(slot)===service&&
        slot.timezone===current.timezone&&recoveryDay(slot.starts_at,current.timezone)===day&&Date.parse(slot.starts_at)>Date.now()&&
        (!recovery||replacementMatchesRecovery(slot,recovery,booking,Date.now())))});
    }).catch(e=>{
      if(!controller.signal.aborted)setSnapshot({day,revision,slots:[],error:e instanceof Error?e.message:"Could not load replacement times."});
    }).finally(()=>window.clearTimeout(timer));
    return()=>{window.clearTimeout(timer);controller.abort();};
  },[day,today,revision,tenant,originalId,service,serviceText,current.timezone,recovery,booking,expired,invalidated]);

  const loaded=!expired&&!invalidated&&snapshot?.day===day&&snapshot.revision===revision?snapshot:null;
  const source={id:booking.id,version:booking.version,label:formatTime(current.starts_at,current.timezone)};
  // The catalog has opaque slot IDs but no version field. This revision scopes
  // the review to the loaded UI snapshot; the server still validates the slot.
  const candidates=loaded?.slots.map(slot=>({id:slot.id,revision:JSON.stringify(recovery?
    [day,revision,slot.id,slot.starts_at,slot.professional_id,slot.professional,slot.branch_name,slot.service_id,slot.service]:[day,revision]),
    label:formatTime(slot.starts_at,slot.timezone)+" · "+slot.professional+(slot.branch_name?" · "+slot.branch_name:""),
    selectable:true}))??[];
  const reviewed=currentCalendarCandidate(source,candidates,selection);
  const selected=loaded?.slots.find(slot=>slot.id===reviewed?.id);
  const validDay=Boolean(day&&day>=today&&!expired&&!invalidated);

  async function submit(){
    if(!selected||write.current||blocked.current||expired||!session.can_use_operations||!(Date.parse(session.expires_at)>Date.now()))return;
    if(recovery&&(recovery.tenant!==tenant||recovery.sessionRef!==session.session_id||
      !replacementMatchesRecovery(selected,recovery,booking,Date.now()))){
      setExpired(true);setSelection(null);setError("This recovery suggestion expired or changed. Close and check alternatives again.");return;
    }
    if(Date.parse(current.starts_at)<=Date.now()||Date.parse(selected.starts_at)<=Date.now()){
      setError("An appointment time has passed. Reload available times.");return;
    }
    const body={slot_id:selected.id,expected_version:booking.version,
      ...(recovery?.incidentId?{incident_id:recovery.incidentId}:{})};
    const signature=JSON.stringify(body);
    const retrying=idempotency.current?.signature===signature;
    if(!retrying)idempotency.current={signature,key:crypto.randomUUID()};
    const attempt=idempotency.current;
    if(!attempt)return;
    const controller=new AbortController();write.current=controller;setBusy(true);setError("");
    let postStarted=false;
    try{
      if(recovery&&!retrying){
        const rows=await request<Slot[]>(apiBase,catalogDayPath(tenant,day)+"&"+new URLSearchParams({service:serviceText}),{signal:controller.signal});
        if(controller.signal.aborted)return;
        const matches=rows.filter(row=>row.id===selected.id);
        if(matches.length!==1||!replacementMatchesRecovery(matches[0],recovery,booking,Date.now())||
          matches[0].professional!==selected.professional||matches[0].branch_name!==selected.branch_name||
          matches[0].professional_id!==selected.professional_id||matches[0].service!==selected.service){
          idempotency.current=null;setSelection(null);setRevision(n=>n+1);
          setError("The reviewed replacement is no longer available or changed. Review fresh availability before sending.");return;
        }
      }
      if(controller.signal.aborted||blocked.current)return;
      postStarted=true;
      const proposal=await request<Proposal>(apiBase,"/schedule/reception-bookings/"+encodeURIComponent(booking.id)+"/proposals",{
        method:"POST",tenant,sessionRef:session.session_id,key:attempt.key,body,signal:controller.signal,
      });
      if(!controller.signal.aborted)onSent(proposal);
    }catch(e){
      if(controller.signal.aborted)return;
      if(!postStarted&&!retrying)idempotency.current=null;
      if(e instanceof ApiFailure&&e.status===401){onExpired();onClose();return;}
      if(recovery&&e instanceof ApiFailure&&([403,404].includes(e.status)||(e.status===409&&e.code!=="SLOT_UNAVAILABLE"))){
        setExpired(true);setSelection(null);
      }
      if(e instanceof ApiFailure&&e.code==="SLOT_UNAVAILABLE"){
        // A definitive slot conflict is not an ambiguous transport failure.
        // Recovery must be freshly reviewed before another attempt.
        if(recovery)idempotency.current=null;
        setSelection(null);
        setRevision(n=>n+1);
      }
      setError(e instanceof Error?e.message:"Could not send the proposal. Try again.");
    }finally{
      write.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <dialog ref={modal} className="sq-sheet wf-booking-sheet wf-premium-sheet" aria-labelledby="wf-propose-heading"
    onCancel={event=>{event.preventDefault();if(!write.current)onClose();}}>
    <button type="button" className="sq-close" aria-label="Close proposal" onClick={onClose} disabled={busy}>×</button>
    <section className="sq-section">
      <h2 id="wf-propose-heading" ref={heading} tabIndex={-1}>Propose a new time</h2>
      <p className={styles.context}>{tokenLabel(booking.token_number)} · {current.service} · {formatTime(current.starts_at,current.timezone)}</p>
      {!invalidated&&<p>Only the customer can accept this proposal. Their current booking stays confirmed. The new time is not held and will be checked again when they accept.</p>}
      {recovery&&!invalidated&&<p>{calendarMove?"Calendar move · Review the freshly checked replacement before sending. No appointment has moved.":"Recovery suggestion · Review the freshly checked replacement before sending. No appointment has moved."}</p>}
      {invalidated&&<p ref={recoveryNotice} tabIndex={-1} role="alert" className="sq-error">This calendar review is no longer current. Close it, check the latest calendar and review a replacement again.</p>}
      {expired&&!invalidated&&<p role="alert" className="sq-error">Recovery suggestion expired or changed. Close this proposal and check alternatives again.</p>}
      <form className="sq-form" onSubmit={event=>{event.preventDefault();void submit();}}>
        <label>New appointment date ({current.timezone})<input type="date" min={today} required value={day} disabled={busy||Boolean(recovery)||disabled}
          onChange={event=>{setDay(event.target.value);setSelection(null);setRevision(n=>n+1);setError("");}}/></label>
        {validDay&&!loaded&&<p role="status">Loading replacement times.</p>}
        {loaded?.error&&<>
          <p role="alert" className="sq-error">{loaded.error}</p>
          <button type="button" className="sq-outline" onClick={()=>{heading.current?.focus();setSelection(null);setRevision(n=>n+1);}}>Retry availability</button>
        </>}
        {loaded&&!loaded.error&&loaded.slots.length===0&&<p>{recovery?"The suggested replacement is no longer available. Close and check alternatives again.":"No available times for this service on that date. Choose another date."}</p>}
        {loaded&&loaded.slots.length>0&&<CalendarSelectionPreview key={JSON.stringify([day,revision])}
          source={source} candidates={candidates} initialCandidateId={calendarMove?recovery?.slotId:undefined} disabled={busy||disabled||expired} onReview={next=>{setSelection(next);setError("");}}/>}
        {error&&<p role="alert" className="sq-error">{error}</p>}
        <button type="submit" className="sq-primary" disabled={busy||disabled||expired||invalidated||!selected}>{busy?(invalidated?"Checking request…":"Sending..."):"Send proposal to customer"}</button>
        <button type="button" className="sq-outline" disabled={busy} onClick={onClose}>Cancel proposal</button>
      </form>
    </section>
  </dialog>;
}
