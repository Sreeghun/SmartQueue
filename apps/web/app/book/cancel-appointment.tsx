"use client";

import {useEffect,useId,useRef,useState} from "react";
import {apiBase,ApiFailure,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking} from "../../lib/schedule-api";
import {readBookingHistory} from "./booking-history-response";
import {safeAppointmentTime} from "../../../../packages/schedule-client/appointment-history";

export function CancelAppointment({booking,sessionRef,snapshotAt,checkingStatus,onCheckStatus,onCancelled,onExpired}:{
  booking:Booking;sessionRef:string;snapshotAt:number;checkingStatus:boolean;onCheckStatus:()=>void;onCancelled:(booking:Booking,restoreFocus:boolean)=>void;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [failedSnapshot,setFailedSnapshot]=useState<number|null>(null);
  const stale=failedSnapshot!==null&&snapshotAt<=failedSnapshot;
  const panel=useId();
  const openButton=useRef<HTMLButtonElement>(null);
  const confirmButton=useRef<HTMLButtonElement>(null);
  const keepButton=useRef<HTMLButtonElement>(null);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{if(open)keepButton.current?.focus();},[open]);

  async function cancel(){
    if(pending.current||stale)return;
    const controller=new AbortController();
    pending.current=controller;
    // A timed-out response may have committed. Keep the existing explicit
    // status-check path and do not automatically send another cancellation.
    const deadline=new AbortController();
    const timer=setTimeout(()=>deadline.abort(),12_000);
    const signal=AbortSignal.any([controller.signal,deadline.signal]);
    setBusy(true);
    setError("");
    try{
      const response=await request<unknown>(apiBase,`/schedule/bookings/${encodeURIComponent(booking.id)}`,
        {method:"PATCH",sessionRef,signal,body:{action:"cancel",expected_version:booking.version}});
      if(controller.signal.aborted)return;
      const next=readBookingHistory([response])?.[0];
      if(!next||next.id!==booking.id||next.status!=="cancelled"||next.version!==booking.version+1||
        next.token_number!==booking.token_number||next.slot.id!==booking.slot.id||
        next.slot.tenant_id!==booking.slot.tenant_id||next.slot.service_id!==booking.slot.service_id||Date.parse(next.slot.starts_at)!==Date.parse(booking.slot.starts_at)||
        (next.dependent!=null)!==(booking.dependent!=null)||
        (booking.dependent!=null&&(!booking.dependent.id||next.dependent?.id!==booking.dependent.id)))
        throw new Error("Could not verify the cancellation. Refresh the appointment before trying again.");
      onCancelled(next,document.activeElement===confirmButton.current);
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      setFailedSnapshot(snapshotAt);
      setError(cause instanceof ApiFailure&&cause.status===409
        ?"This appointment changed. Refresh to review its current status."
        :"Could not verify the cancellation. Refresh the appointment before trying again.");
    }finally{
      clearTimeout(timer);
      if(pending.current===controller)pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div className="sq-form">
    <button ref={openButton} type="button" className="sq-outline" aria-expanded={open}
      aria-controls={open?panel:undefined} disabled={busy} onClick={()=>setOpen(true)}>Cancel booking</button>
    {open&&<section id={panel} aria-label="Review cancellation" data-cancellation-booking={booking.id} data-cancellation-version={booking.version} className="sq-panel sq-form" style={{paddingInline:"clamp(10px, 3vw, 24px)",gap:".6rem"}}>
      <strong>Cancel this visit?</strong>
      <p>{booking.slot.service} · {tokenLabel(booking.token_number)} · {safeAppointmentTime(booking.slot.starts_at,booking.slot.timezone)??"Time unavailable"}</p>
      {booking.dependent&&<p>Booked for {booking.dependent.name}</p>}
      <p>This only cancels this appointment. Other appointments in a group are unchanged.</p>
      <div className="sq-actions">
        <button ref={keepButton} type="button" className="sq-outline" disabled={busy} onClick={()=>{
          setOpen(false);openButton.current?.focus();
        }}>Keep appointment</button>
        <button ref={confirmButton} type="button" className="sq-outline" aria-disabled={busy||stale} aria-busy={busy}
          onClick={()=>{if(!busy&&!stale)void cancel();}}>
          Confirm cancellation
        </button>
      </div>
      {error&&stale&&<>
        <p className="sq-error" role="alert">{error}</p>
        <button type="button" className="sq-outline" style={{minHeight:44}}
          aria-disabled={checkingStatus} onClick={()=>{if(!checkingStatus)onCheckStatus();}}>Check appointment status</button>
      </>}
    </section>}
  </div>;
}
