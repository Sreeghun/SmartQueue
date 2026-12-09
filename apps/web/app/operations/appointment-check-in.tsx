"use client";

import {useEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,formatTime,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking} from "../../lib/schedule-api";

type Preview={token_number:number;service:string;starts_at:string;timezone:string};
const endpoint="/schedule/appointment-check-in";

export function AppointmentCheckIn({tenant,sessionRef,onExpired,onCheckedIn}:{
  tenant:string;sessionRef:string;onExpired:()=>void;onCheckedIn:()=>void;
}){
  const [code,setCode]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);

  async function submit(action:"preview"|"check_in"|"start"){
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setError("");
    setNotice("");
    const options={method:"POST",sessionRef,tenant,body:{code:code.trim(),...(action==="start"?{start_service:true}:{})},signal:controller.signal};
    try{
      if(action!=="preview"){
        const booking=await request<Booking>(apiBase,endpoint,options);
        if(controller.signal.aborted)return;
        setCode("");
        setPreview(null);
        setNotice(`${tokenLabel(booking.token_number)} ${booking.status==="serving"?"appointment started.":"checked in."}`);
        onCheckedIn();
      }else{
        const result=await request<Preview>(apiBase,`${endpoint}/preview`,options);
        if(!controller.signal.aborted)setPreview(result);
      }
    }catch(failure){
      if(controller.signal.aborted)return;
      if(failure instanceof ApiFailure&&failure.status===401)onExpired();
      if(failure instanceof ApiFailure&&failure.code==="CHECK_IN_UNAVAILABLE"){
        setCode("");
        setPreview(null);
      }
      setError(failure instanceof Error?failure.message:"Unable to update this appointment.");
    }finally{
      active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div className="sq-panel">
    <form className="sq-form" onSubmit={event=>{event.preventDefault();void submit("preview");}}>
      <h3>Appointment QR at reception</h3>
      <label>Scan or paste the appointment code
        <input value={code} onChange={event=>{setCode(event.target.value);setError("");setNotice("");}}
          disabled={busy||preview!==null} required maxLength={64} autoComplete="off" spellCheck={false}/>
      </label>
      {!preview&&<button type="submit" className="sq-primary"
        disabled={busy||!/^Appointment [A-Za-z0-9_-]{43}$/.test(code.trim())}>Review appointment</button>}
      {preview&&<div>
        <p>{tokenLabel(preview.token_number)} · {preview.service} · {formatTime(preview.starts_at,preview.timezone)}</p>
        <div className="sq-actions">
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>void submit("start")}>Start appointment</button>
          <button type="button" className="sq-outline" disabled={busy} onClick={()=>void submit("check_in")}>Check in only</button>
          <button type="button" className="sq-outline" disabled={busy}
            onClick={()=>{setPreview(null);setCode("");setError("");}}>Clear code</button>
        </div>
      </div>}
      <small>Start when the professional is ready. If the customer is early or needs to wait, check in only. For manual check-in, open Reservations.</small>
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </form>
  </div>;
}
