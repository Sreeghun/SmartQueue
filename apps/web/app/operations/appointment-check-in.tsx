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

  async function submit(confirm:boolean){
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setError("");
    setNotice("");
    const options={method:"POST",sessionRef,tenant,body:{code:code.trim()},signal:controller.signal};
    try{
      if(confirm){
        const booking=await request<Booking>(apiBase,endpoint,options);
        if(controller.signal.aborted)return;
        setCode("");
        setPreview(null);
        setNotice(`${tokenLabel(booking.token_number)} checked in.`);
        onCheckedIn();
      }else{
        const result=await request<Preview>(apiBase,`${endpoint}/preview`,options);
        if(!controller.signal.aborted)setPreview(result);
      }
    }catch(failure){
      if(controller.signal.aborted)return;
      if(failure instanceof ApiFailure&&failure.status===401)onExpired();
      if(failure instanceof ApiFailure&&failure.status===409){
        setCode("");
        setPreview(null);
      }
      setError(failure instanceof Error?failure.message:"Unable to check in this appointment.");
    }finally{
      active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div className="sq-panel">
    <form className="sq-form" onSubmit={event=>{event.preventDefault();void submit(false);}}>
      <h3>Appointment QR check-in</h3>
      <label>Scan or paste the appointment code
        <input value={code} onChange={event=>{setCode(event.target.value);setError("");setNotice("");}}
          disabled={busy||preview!==null} required maxLength={64} autoComplete="off" spellCheck={false}/>
      </label>
      {!preview&&<button type="submit" className="sq-primary"
        disabled={busy||!/^Appointment [A-Za-z0-9_-]{43}$/.test(code.trim())}>Review check-in</button>}
      {preview&&<div>
        <p>{tokenLabel(preview.token_number)} · {preview.service} · {formatTime(preview.starts_at,preview.timezone)}</p>
        <div className="sq-actions">
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>void submit(true)}>Confirm check-in</button>
          <button type="button" className="sq-outline" disabled={busy}
            onClick={()=>{setPreview(null);setCode("");setError("");}}>Clear code</button>
        </div>
      </div>}
      <small>For manual check-in, open Reservations.</small>
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {notice&&<p role="status">{notice}</p>}
    </form>
  </div>;
}
