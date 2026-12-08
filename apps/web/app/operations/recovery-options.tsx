"use client";

import {useEffect,useId,useRef,useState} from "react";
import type {FormEvent} from "react";
import {ApiFailure,apiBase,formatTime,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session} from "../../lib/schedule-api";

const causes={
  delay:"Service delay",
  staff_absence:"Professional unavailable",
  equipment_failure:"Equipment failure",
  closure:"Appointment closure",
} as const;
type Cause=keyof typeof causes;
type Option={
  slot_id:string;professional:string;branch:string|null;starts_at:string;
  estimated_finish:string;upper_finish:string;deadline_risk:string;
};
type Suggestions={booking_id:string;expected_version:number;options:Option[]};
type Props={
  booking:Booking;tenant:string;session:Session;disabled?:boolean;onExpired:()=>void;
};

export function RecoveryOptionsAction(props:Props){
  const {booking,tenant,session}=props;
  if(booking.status!=="confirmed"||booking.source!=="self"||booking.slot.allocation!=="appointment")return null;
  return <RecoveryTrigger key={JSON.stringify([tenant,session.session_id,booking.id,booking.version])} {...props}/>;
}

function RecoveryTrigger({disabled,...props}:Props){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  function close(){
    setOpen(false);
    trigger.current?.focus();
  }
  return <>
    <button type="button" ref={trigger} className="sq-outline" disabled={disabled} aria-haspopup="dialog"
      onClick={()=>setOpen(true)}>Find recovery options</button>
    {open&&<RecoveryDialog {...props} onClose={close}/>}
  </>;
}

function RecoveryDialog({booking,tenant,session,onExpired,onClose}:Props&{onClose:()=>void}){
  const heading=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const pending=useRef<AbortController|null>(null);
  const [cause,setCause]=useState<Cause>("delay");
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [options,setOptions]=useState<Option[]|null>(null);
  const current=booking.slot;
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return()=>{pending.current?.abort();element?.close();};
  },[]);

  function changeCause(value:Cause){
    pending.current?.abort();
    pending.current=null;
    setCause(value);
    setLoading(false);
    setError("");
    setOptions(null);
  }

  async function lookup(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setLoading(true);
    setOptions(null);
    setError("");
    try{
      const query=new URLSearchParams({cause,limit:"5"});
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
      setOptions(reply.options.slice(0,5).filter(item=>Date.parse(item.starts_at)>now));
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onClose();onExpired();return;}
      setError(e instanceof Error?e.message:"Could not load recovery options. Try again.");
    }finally{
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
      <p>These suggestions do not hold a slot or change the current booking. To offer a new time, use the separate proposal action. The customer must accept it.</p>
      <form className="sq-form" onSubmit={event=>void lookup(event)}>
        <label>Reason for recovery<select value={cause} onChange={event=>changeCause(event.target.value as Cause)}>
          {Object.entries(causes).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <button type="submit" className="sq-primary" disabled={loading}>{loading?"Looking for options…":"Check alternatives"}</button>
        <button type="button" className="sq-outline" onClick={onClose}>Close recovery options</button>
      </form>
      {loading&&<p role="status">Checking eligible appointments.</p>}
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {options?.length===0&&<p role="status">No eligible options found. Try a manual availability check.</p>}
      {!!options?.length&&<ol aria-label="Suggested appointments">
        {options.map(option=><li key={option.slot_id}>
          <p><strong>{formatTime(option.starts_at,current.timezone)}</strong> · {option.professional}
            {option.branch?" · "+option.branch:""}</p>
          <p>Estimated finish: {formatTime(option.estimated_finish,current.timezone)} to {formatTime(option.upper_finish,current.timezone)}.</p>
          {option.deadline_risk==="at_risk"&&<p className="sq-error">Estimated finish exceeds the deadline.</p>}
          {option.deadline_risk==="tight"&&<p className="sq-error">The deadline is tight.</p>}
        </li>)}
      </ol>}
    </section>
  </dialog>;
}
