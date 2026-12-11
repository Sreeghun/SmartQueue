"use client";

import {useEffect,useId,useRef,useState} from "react";
import type {FormEvent} from "react";
import {ApiFailure,apiBase,formatTime,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session} from "../../lib/schedule-api";
import {makeRecoverySelection} from "./recovery-proposal-selection";
import type {RecoveryProposalSelection} from "./recovery-proposal-selection";

const causes={
  delay:"Service delay",
  staff_absence:"Professional unavailable",
  equipment_failure:"Equipment failure",
  closure:"Business-wide closure",
  branch_closure:"One branch closed",
} as const;
type Cause=keyof typeof causes;
type KnownIncident={id:string;cause:Extract<Cause,"branch_closure"|"staff_absence"|"equipment_failure">};
const explanation:Record<Cause,string>={
  delay:"Compare estimated completion ranges. An earlier finish is not guaranteed.",
  staff_absence:"Only other active professionals are considered for the same service.",
  equipment_failure:"Only other active equipment of the assigned kind is considered.",
  closure:"Avoids the original business-local date and recorded closures. Confirm actual operating conditions with staff.",
  branch_closure:"Looks for the same service at another active branch, including same-day openings. Check that the alternate branch can receive the customer.",
};
type Option={
  slot_id:string;professional:string;branch:string|null;starts_at:string;
  estimated_finish:string;upper_finish:string;deadline_risk:string;
};
type Suggestions={booking_id:string;expected_version:number;options:Option[]};
type Props={
  booking:Booking;tenant:string;timezone:string;session:Session;disabled?:boolean;onExpired:()=>void;
  incident?:KnownIncident;openOnMount?:boolean;
  onReview:(selection:RecoveryProposalSelection)=>boolean;
};

export function RecoveryOptionsAction(props:Props){
  const {booking,tenant,session}=props;
  if(booking.status!=="confirmed"||booking.source!=="self"||booking.slot.allocation!=="appointment")return null;
  return <RecoveryTrigger key={JSON.stringify([tenant,session.session_id,booking.id,booking.version])} {...props}/>;
}

function RecoveryTrigger({disabled,...props}:Props){
  const [open,setOpen]=useState(props.openOnMount??false);
  const trigger=useRef<HTMLButtonElement>(null);
  function close(){
    setOpen(false);
    trigger.current?.focus();
  }
  return <>
    <button type="button" ref={trigger} className="sq-outline" disabled={disabled||open} aria-haspopup="dialog"
      onClick={()=>setOpen(true)}>{props.incident?"Find incident alternatives":"Find recovery options"}</button>
    {open&&<RecoveryDialog {...props} onClose={close}/>}
  </>;
}

function RecoveryDialog({booking,tenant,timezone,session,onExpired,onClose,onReview,incident}:Props&{onClose:()=>void}){
  const heading=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const pending=useRef<AbortController|null>(null);
  const [cause,setCause]=useState<Cause>(incident?.cause??"delay");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [options,setOptions]=useState<Option[]|null>(null);
  const [receivedAt,setReceivedAt]=useState(0);
  const current=booking.slot;
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return()=>{pending.current?.abort();element?.close();};
  },[]);

  useEffect(()=>{
    if(!receivedAt)return;
    const timer=setTimeout(()=>{
      setOptions(null);setError("Recovery suggestions expired. Check alternatives again.");
    },Math.max(0,receivedAt+60_000-Date.now()));
    return()=>clearTimeout(timer);
  },[receivedAt]);
  function changeCause(value:Cause){
    pending.current?.abort();
    pending.current=null;
    setCause(value);
    setLoading(false);
    setError("");
    setOptions(null);setReceivedAt(0);
  }

  async function lookup(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setLoading(true);
    setOptions(null);setReceivedAt(0);
    setError("");
    const timeout=setTimeout(()=>{
      if(pending.current!==controller)return;
      pending.current=null;
      controller.abort();
      setLoading(false);
      setError("Checking alternatives took too long. Check again for the same reason.");
    },10_000);
    controller.signal.addEventListener("abort",()=>clearTimeout(timeout),{once:true});
    try{
      const query=new URLSearchParams({cause,limit:"5",...(incident?{incident_id:incident.id}:{})});
      const path="/schedule/reception-bookings/"+encodeURIComponent(booking.id)+"/recovery-options?"+query;
      const reply=await request<Suggestions>(apiBase,path,{
        method:"GET",tenant,sessionRef:session.session_id,signal:controller.signal,
      });
      if(controller.signal.aborted)return;
      if(reply.booking_id!==booking.id||reply.expected_version!==booking.version){
        setError("This reservation changed. Refresh the workspace before checking options.");
        return;
      }
      const now=Date.now();
      setReceivedAt(now);
      setOptions(reply.options.slice(0,5).filter(item=>Date.parse(item.starts_at)>now));
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onClose();onExpired();return;}
      if(e instanceof ApiFailure){
        if(e.status===403||e.status===404)setError("Recovery options are unavailable to this staff session. Refresh access or the reservation.");
        else if(e.code==="DISRUPTION_CHANGED")setError("This disruption no longer applies. Close and refresh the affected appointments.");
        else if(e.status===409)setError("This reservation changed or cannot receive a proposal. Refresh the workspace.");
        else if(e.code==="RESOURCE_NOT_ASSIGNED")setError("No equipment is assigned to the original appointment. Check the assignment manually; no action was taken.");
        else if(e.code==="BRANCH_NOT_ASSIGNED")setError("No branch is assigned to the original appointment. Check availability manually; nothing has changed.");
        else if(e.code==="RECOVERY_FORECAST_LIMIT")setError("Too many active reservations to estimate safely. Use manual scheduling or retry later.");
        else setError("Could not load recovery options. Try again.");
      }else setError("Could not load recovery options. Try again.");
    }finally{
      clearTimeout(timeout);
      if(pending.current===controller){
        pending.current=null;
        if(!controller.signal.aborted)setLoading(false);
      }
    }
  }
  return <dialog ref={dialog} className="sq-sheet wf-booking-sheet wf-premium-sheet" aria-labelledby={heading}
    onCancel={event=>{event.preventDefault();onClose();}}>
    <section className="sq-section">
      <h2 id={heading}>Recovery options</h2>
      <p>{tokenLabel(booking.token_number)} · {current.service} · {formatTime(current.starts_at,current.timezone)}</p>
      <p>These suggestions do not hold a slot or change the current booking. Review a suggestion as a proposal to check availability again. The customer must accept it.</p>
      <form className="sq-form" onSubmit={event=>void lookup(event)}>
        {incident?<p>Recorded reason: {causes[cause]}</p>:<label>Reason for recovery<select value={cause} onChange={event=>changeCause(event.target.value as Cause)}>
          {Object.entries(causes).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>}
        <button type="submit" className="sq-primary" aria-disabled={loading} aria-busy={loading}>{loading?"Looking for options…":"Check alternatives"}</button>
        {error&&<p role="alert" className="sq-error">{error}</p>}
        <button type="button" className="sq-outline" onClick={onClose}>Close recovery options</button>
      </form>
      <p>{explanation[cause]}</p>
      {loading&&<p role="status">Checking eligible appointments.</p>}
      {options?.length===0&&<p role="status">No eligible options found. No appointment has changed. Try a manual availability check.</p>}
      {!!options?.length&&<ol aria-label="Suggested appointments">
        {options.map(option=><li key={option.slot_id}>
          <p><strong>{formatTime(option.starts_at,current.timezone)}</strong> · {option.professional}
            {option.branch?" · "+option.branch:""}</p>
          <p>Estimated finish: {formatTime(option.estimated_finish,current.timezone)} to {formatTime(option.upper_finish,current.timezone)}.</p>
          {option.deadline_risk==="on_track"&&<p>Estimated within the deadline; not guaranteed.</p>}
          {option.deadline_risk==="none"&&<p>No finish-by deadline specified.</p>}
          {option.deadline_risk==="at_risk"&&<p className="sq-error">Estimated finish exceeds the deadline.</p>}
          {option.deadline_risk==="tight"&&<p className="sq-error">The deadline is tight.</p>}
          <button type="button" className="sq-outline" onClick={()=>{
            const selection=makeRecoverySelection(booking,tenant,session.session_id,timezone,option,receivedAt,Date.now());
            if(!selection||!onReview(incident?{...selection,incidentId:incident.id}:selection)){
              setOptions(null);setError("This suggestion expired or the reservation or staff access changed. Check alternatives again.");return;
            }
            onClose();
          }}>Review as proposal</button>
        </li>)}
      </ol>}
    </section>
  </dialog>;
}
