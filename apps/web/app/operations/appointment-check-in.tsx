"use client";

import {useEffect,useId,useRef,useState} from "react";
import {ApiFailure,apiBase,formatTime,request,tokenLabel} from "../../lib/schedule-api";
import type {Booking} from "../../lib/schedule-api";

import {Camera,CheckCircle2,Clock3,QrCode} from "lucide-react";
import {AppointmentQrCamera,appointmentCode} from "./appointment-qr-camera";
import styles from "./appointment-check-in.module.css";

type Preview={token_number:number;service:string;starts_at:string;timezone:string};
const endpoint="/schedule/appointment-check-in";

export function AppointmentCheckIn({tenant,sessionRef,onExpired,onCheckedIn,onOpenReservations}:{
  tenant:string;sessionRef:string;onExpired:()=>void;onCheckedIn:()=>void;onOpenReservations:()=>void;
}){
  const [code,setCode]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const id=useId();
  const [camera,setCamera]=useState(false);
  const [cameraNote,setCameraNote]=useState("");
  const [result,setResult]=useState<Booking|null>(null);
  const field=useRef<HTMLInputElement>(null),review=useRef<HTMLHeadingElement>(null),success=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{if(preview)review.current?.focus();},[preview]);
  useEffect(()=>{if(result)success.current?.focus();},[result]);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);

  async function submit(action:"preview"|"check_in"|"start",scanned=code){
    if(active.current||!appointmentCode.test(scanned.trim()))return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setError("");
    setCamera(false);setCameraNote("");setResult(null);
    const options={method:"POST",sessionRef,tenant,body:{code:scanned.trim(),...(action==="start"?{start_service:true}:{})},signal:controller.signal};
    try{
      if(action!=="preview"){
        const booking=await request<Booking>(apiBase,endpoint,options);
        if(controller.signal.aborted)return;
        setCode("");
        setPreview(null);
        setResult(booking);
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

  function reset(){
    setCode("");setPreview(null);setError("");setCameraNote("");setResult(null);
    window.requestAnimationFrame(()=>field.current?.focus());
  }

  return <section aria-labelledby={id} className={"sq-panel "+styles.panel}>
    <header className={styles.heading}><span><QrCode size={22} aria-hidden="true"/></span><div>
      <p className="sq-kicker">Appointment arrivals</p><h3 id={id}>Appointment QR at reception</h3>
      <p>Scan the customer’s QR, review their visit, then confirm what happens next.</p>
    </div></header>
    <ol className={styles.steps} aria-label="QR check-in steps">
      {["Scan code","Review visit","Confirm arrival"].map((label,i)=><li key={label}
        aria-current={(result?2:preview?1:0)===i?"step":undefined}><span>{i+1}</span>{label}</li>)}
    </ol>
    {!preview&&!result&&<div className={styles.entry}>
      {camera?<AppointmentQrCamera onClose={reason=>{setCamera(false);setCameraNote(reason??"");}}
        onCode={read=>{setCode(read);void submit("preview",read);}}/>:<>
        <div className={styles.intro}><div><strong>Scan with this device</strong><p>Read the QR live. No photo or upload.</p></div>
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>{setCamera(true);setCameraNote("");setError("");}}>
            <Camera size={18} aria-hidden="true"/> Open camera
          </button></div>
        {cameraNote&&<p role="status">{cameraNote}</p>}
        <form className={"sq-form "+styles.manual} onSubmit={event=>{event.preventDefault();void submit("preview");}}>
          <label>Scan or paste the appointment code
            <input ref={field} value={code} onChange={event=>{setCode(event.target.value);setError("");}}
              disabled={busy} required maxLength={64} autoComplete="off" spellCheck={false} placeholder="Desk scanner or pasted code"/>
          </label>
          <button type="submit" className="sq-outline" disabled={busy||!appointmentCode.test(code.trim())}>
            {busy?"Looking up appointment…":"Review appointment"}
          </button>
        </form>
      </>}
    </div>}
    {preview&&<div className={styles.entry}>
      <div className={styles.summary}><div><p className="sq-kicker">Appointment found</p>
        <h4 ref={review} tabIndex={-1}>{preview.service}</h4></div><span className={styles.token}>{tokenLabel(preview.token_number)}</span>
        <p><Clock3 size={16} aria-hidden="true"/> Scheduled {formatTime(preview.starts_at,preview.timezone)}</p>
      </div>
      <div className={styles.choices}>
        <div><button type="button" className="sq-primary" disabled={busy} onClick={()=>void submit("start")}>Start appointment</button>
          <p>Begin service when the appointment is due and the professional is ready.</p></div>
        <div><button type="button" className="sq-outline" disabled={busy} onClick={()=>void submit("check_in")}>Check in only</button>
          <p>Record arrival now. Start service later from Reservations.</p></div>
      </div>
      <button type="button" className="sq-outline" disabled={busy} onClick={reset}>Clear code</button>
    </div>}
    {result&&<div className={styles.receipt}><CheckCircle2 size={23} aria-hidden="true"/><div className={styles.entry}>
      <p role="status" ref={success} tabIndex={-1}><strong>{tokenLabel(result.token_number)} {result.status==="serving"?"appointment started.":"checked in."}</strong></p>
      <p>{result.status==="serving"?"This visit is now Serving. Track or complete it in Reservations.":"Arrival recorded. Start the visit from Reservations when the professional is ready."}</p>
      <div className={styles.intro}><button type="button" className="sq-primary" onClick={onOpenReservations}>Open Reservations</button>
        <button type="button" className="sq-outline" onClick={reset}>Scan next</button></div>
    </div></div>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {!result&&<p className={styles.fallback}>No QR? <button type="button" onClick={onOpenReservations}>Open Reservations</button> for manual check-in.</p>}
  </section>;
}
