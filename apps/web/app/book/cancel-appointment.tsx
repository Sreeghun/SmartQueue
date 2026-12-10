"use client";

import {useEffect,useId,useRef,useState} from "react";
import {apiBase,ApiFailure,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking} from "../../lib/schedule-api";
import {safeAppointmentTime} from "../../../../packages/schedule-client/appointment-history";

export function CancelAppointment({booking,sessionRef,snapshotAt,onCancelled,onExpired}:{
  booking:Booking;sessionRef:string;snapshotAt:number;onCancelled:(booking:Booking)=>void;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [failedSnapshot,setFailedSnapshot]=useState<number|null>(null);
  const stale=failedSnapshot!==null&&snapshotAt<=failedSnapshot;
  const panel=useId();
  const openButton=useRef<HTMLButtonElement>(null);
  const keepButton=useRef<HTMLButtonElement>(null);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{if(open)keepButton.current?.focus();},[open]);

  async function cancel(){
    if(pending.current||stale)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);
    setError("");
    try{
      const next=await request<Booking>(apiBase,`/schedule/bookings/${encodeURIComponent(booking.id)}`,
        {method:"PATCH",sessionRef,signal:controller.signal,body:{action:"cancel",expected_version:booking.version}});
      if(controller.signal.aborted)return;
      if(next.id!==booking.id||next.status!=="cancelled")
        throw new Error("Could not verify the cancellation. Refresh the appointment before trying again.");
      onCancelled(next);
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      setFailedSnapshot(snapshotAt);
      setError(cause instanceof ApiFailure&&cause.status===409
        ?"This appointment changed. Refresh to review its current status."
        :"Could not verify the cancellation. Refresh the appointment before trying again.");
    }finally{
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div className="sq-form">
    <button ref={openButton} type="button" className="sq-outline" aria-expanded={open}
      aria-controls={open?panel:undefined} disabled={busy} onClick={()=>setOpen(true)}>Cancel booking</button>
    {open&&<section id={panel} aria-label="Review cancellation" className="sq-panel sq-form">
      <strong>Cancel this visit?</strong>
      <p>{booking.slot.service} · {tokenLabel(booking.token_number)} · {safeAppointmentTime(booking.slot.starts_at,booking.slot.timezone)??"Time unavailable"}</p>
      {booking.dependent&&<p>Booked for {booking.dependent.name}</p>}
      <p>This only cancels this appointment. Other appointments in a group are unchanged.</p>
      <div className="sq-actions">
        <button ref={keepButton} type="button" className="sq-outline" disabled={busy} onClick={()=>{
          setOpen(false);openButton.current?.focus();
        }}>Keep appointment</button>
        <button type="button" className="sq-outline" aria-disabled={busy||stale} aria-busy={busy}
          onClick={()=>{if(!busy&&!stale)void cancel();}}>
          Confirm cancellation
        </button>
      </div>
      {error&&<p className="sq-error" role="alert">{error}</p>}
    </section>}
  </div>;
}
