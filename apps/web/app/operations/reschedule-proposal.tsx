"use client";

import {useEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,catalogDayPath,formatTime,localDate,request,serviceKey,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session,Slot} from "../../lib/schedule-api";
import {CalendarSelectionPreview} from "./calendar-selection";
import {currentCalendarCandidate} from "./calendar-selection-model";
import type {CalendarSelection} from "./calendar-selection-model";

type Proposal={id:string;booking_id:string;current:Slot;replacement:Slot;expires_at:string;status:string};

export function RescheduleProposalAction({booking,tenant,session,disabled,onExpired}:{
  booking:Booking;tenant:string;session:Session;disabled:boolean;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [sent,setSent]=useState("");
  return <>
    <button type="button" className="sq-outline" disabled={disabled} onClick={()=>{setSent("");setOpen(true);}}>
      Propose a new time
    </button>
    {sent&&<p role="status" className="sq-positive">{sent}</p>}
    {open&&<ProposalDialog key={JSON.stringify([tenant,session.session_id,booking.id,booking.version])} booking={booking} tenant={tenant} session={session}
      onClose={()=>setOpen(false)} onExpired={onExpired} onSent={result=>{
        setOpen(false);
        setSent("Proposal sent for "+formatTime(result.replacement.starts_at,result.replacement.timezone)+
          ". The original booking stays confirmed until the customer accepts.");
      }}/>}
  </>;
}

function ProposalDialog({booking,tenant,session,onClose,onExpired,onSent}:{
  booking:Booking;tenant:string;session:Session;onClose:()=>void;onExpired:()=>void;onSent:(proposal:Proposal)=>void;
}){
  const current=booking.slot;
  const [today]=useState(()=>localDate(new Date().toISOString(),current.timezone));
  const [day,setDay]=useState(()=>localDate(current.starts_at,current.timezone));
  const [selection,setSelection]=useState<CalendarSelection|null>(null);
  const [snapshot,setSnapshot]=useState<{day:string;revision:number;slots:Slot[];error:string}|null>(null);
  const [revision,setRevision]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const modal=useRef<HTMLDialogElement>(null);
  const write=useRef<AbortController|null>(null);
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
    if(!day||day<today)return;
    const controller=new AbortController();
    const path=catalogDayPath(tenant,day)+"&"+new URLSearchParams({service:serviceText});
    void request<Slot[]>(apiBase,path,{signal:controller.signal}).then(rows=>{
      if(controller.signal.aborted)return;
      setSnapshot({day,revision,error:"",slots:rows.filter(slot=>slot.tenant_id===tenant&&slot.id!==originalId&&
        slot.allocation==="appointment"&&slot.published&&slot.available&&serviceKey(slot)===service)});
    }).catch(e=>{
      if(!controller.signal.aborted)setSnapshot({day,revision,slots:[],error:e instanceof Error?e.message:"Could not load replacement times."});
    });
    return()=>controller.abort();
  },[day,today,revision,tenant,originalId,service,serviceText]);

  const loaded=snapshot?.day===day&&snapshot.revision===revision?snapshot:null;
  const source={id:booking.id,version:booking.version,label:formatTime(current.starts_at,current.timezone)};
  // The catalog has opaque slot IDs but no version field. This revision scopes
  // the review to the loaded UI snapshot; the server still validates the slot.
  const candidates=loaded?.slots.map(slot=>({id:slot.id,revision:JSON.stringify([day,revision]),
    label:formatTime(slot.starts_at,slot.timezone)+" · "+slot.professional+(slot.branch_name?" · "+slot.branch_name:""),
    selectable:true}))??[];
  const reviewed=currentCalendarCandidate(source,candidates,selection);
  const selected=loaded?.slots.find(slot=>slot.id===reviewed?.id);
  const validDay=Boolean(day&&day>=today);

  async function submit(){
    if(!selected||write.current)return;
    if(Date.parse(current.starts_at)<=Date.now()||Date.parse(selected.starts_at)<=Date.now()){
      setError("An appointment time has passed. Reload available times.");return;
    }
    const body={slot_id:selected.id,expected_version:booking.version};
    const signature=JSON.stringify(body);
    if(idempotency.current?.signature!==signature)idempotency.current={signature,key:crypto.randomUUID()};
    const controller=new AbortController();write.current=controller;setBusy(true);setError("");
    try{
      const proposal=await request<Proposal>(apiBase,"/schedule/reception-bookings/"+encodeURIComponent(booking.id)+"/proposals",{
        method:"POST",tenant,sessionRef:session.session_id,key:idempotency.current.key,body,signal:controller.signal,
      });
      if(!controller.signal.aborted)onSent(proposal);
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();onClose();return;}
      if(e instanceof ApiFailure&&e.code==="SLOT_UNAVAILABLE"){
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
      <h2 id="wf-propose-heading">Propose a new time</h2>
      <p>{tokenLabel(booking.token_number)} · {current.service} · {formatTime(current.starts_at,current.timezone)}</p>
      <p>Only the customer can accept this proposal. Their current booking stays confirmed. The new time is not held and will be checked again when they accept.</p>
      <form className="sq-form" onSubmit={event=>{event.preventDefault();void submit();}}>
        <label>New appointment date ({current.timezone})<input type="date" min={today} required value={day} disabled={busy}
          onChange={event=>{setDay(event.target.value);setSelection(null);setRevision(n=>n+1);setError("");}}/></label>
        {validDay&&!loaded&&<p role="status">Loading replacement times.</p>}
        {loaded?.error&&<>
          <p role="alert" className="sq-error">{loaded.error}</p>
          <button type="button" className="sq-outline" onClick={()=>{setSelection(null);setRevision(n=>n+1);}}>Retry availability</button>
        </>}
        {loaded&&!loaded.error&&loaded.slots.length===0&&<p>No available times for this service on that date. Choose another date.</p>}
        {loaded&&loaded.slots.length>0&&<CalendarSelectionPreview key={JSON.stringify([day,revision])}
          source={source} candidates={candidates} disabled={busy} onReview={next=>{setSelection(next);setError("");}}/>}
        {error&&<p role="alert" className="sq-error">{error}</p>}
        <button type="submit" className="sq-primary" disabled={busy||!selected}>{busy?"Sending...":"Send proposal to customer"}</button>
        <button type="button" className="sq-outline" disabled={busy} onClick={onClose}>Cancel proposal</button>
      </form>
    </section>
  </dialog>;
}
