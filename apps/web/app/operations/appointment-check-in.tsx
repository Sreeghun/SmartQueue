"use client";

import {useEffect,useId,useRef,useState} from "react";
import {ApiFailure,apiBase,formatTime,request,tokenLabel} from "../../lib/schedule-api";


import {Camera,CheckCircle2,Clock3,QrCode} from "lucide-react";
import {AppointmentQrCamera,appointmentCode} from "./appointment-qr-camera";
import styles from "./appointment-check-in.module.css";

type Preview={token_number:number;service:string;starts_at:string;timezone:string};
function previewVisit(value:unknown):Preview{
  if(typeof value!=="object"||value===null)throw new Error("Could not verify this appointment. Review the code again.");
  const row=value as Partial<Preview>;
  if(typeof row.token_number!=="number"||!Number.isSafeInteger(row.token_number)||row.token_number<1||
     typeof row.service!=="string"||typeof row.starts_at!=="string"||!Number.isFinite(Date.parse(row.starts_at))||
     typeof row.timezone!=="string"||!row.timezone)throw new Error("Could not verify this appointment. Review the code again.");
  try {new Intl.DateTimeFormat("en-IN",{timeZone:row.timezone});}
  catch {throw new Error("Could not verify this appointment. Review the code again.");}
  return row as Preview;
}

type Receipt={token_number:number;status:"serving"|"checked_in"};
function readReceipt(value:unknown,expectedToken:number,expectedState:Receipt["status"]):Receipt|null{
  if(typeof value!=="object"||value===null)return null;
  const {token_number,status}=value as Partial<Receipt>;
  return token_number===expectedToken&&status===expectedState?{token_number,status}:null;
}

const endpoint="/schedule/appointment-check-in";
const previewTimeoutMs=10_000;
const actionTimeoutMs=15_000;

export function AppointmentCheckIn({tenant,sessionRef,onExpired,onCheckedIn,onOpenReservations}:{
  tenant:string;sessionRef:string;onExpired:()=>void;onCheckedIn:()=>void;onOpenReservations:(reference?:number)=>void;
}){
  const [code,setCode]=useState("");
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const id=useId();
  const [camera,setCamera]=useState(false);
  const [cameraNote,setCameraNote]=useState("");
  const [result,setResult]=useState<Receipt|null>(null);
  const [unconfirmed,setUnconfirmed]=useState<number|null>(null);
  const cameraButton=useRef<HTMLButtonElement>(null),cameraPanel=useRef<HTMLDivElement>(null);
  const alert=useRef<HTMLParagraphElement>(null);
  const recovery=useRef<HTMLHeadingElement>(null);
  const focusAfter=useRef<"camera"|"field"|"error"|null>(null);
  const actionErrorTrigger=useRef<HTMLButtonElement|null>(null);
  const focusReceipt=useRef(false);
  const field=useRef<HTMLInputElement>(null),review=useRef<HTMLHeadingElement>(null),success=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{if(preview&&document.activeElement===document.body)review.current?.focus();},[preview]);
  useEffect(()=>{
    if(!focusReceipt.current||(!result&&unconfirmed===null))return;
    focusReceipt.current=false;
    if(document.activeElement===document.body)(result?success.current:recovery.current)?.focus();
  },[result,unconfirmed]);
  useEffect(()=>{
    if(busy||camera||!focusAfter.current)return;
    const target=focusAfter.current;
    focusAfter.current=null;
    const current=document.activeElement;
    const trigger=actionErrorTrigger.current;
    actionErrorTrigger.current=null;
    if(current!==document.body&&current!==cameraButton.current&&current!==field.current&&current!==trigger)return;
    if(target==="camera")cameraButton.current?.focus();
    else if(target==="field")field.current?.focus();
    else alert.current?.focus();
  },[busy,camera,cameraNote,error]);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);

  function markUnconfirmed(token:number){
    setCode("");setPreview(null);setUnconfirmed(token);
    onCheckedIn(); // Refresh the staff board only; never retry the QR action automatically.
  }

  async function submit(action:"preview"|"check_in"|"start",scanned=code,trigger?:HTMLButtonElement){
    if(active.current||unconfirmed!==null||!appointmentCode.test(scanned.trim())||(action!=="preview"&&!preview))return;
    const reviewedToken=preview?.token_number;
    const focusStayed=()=>!trigger||document.activeElement===trigger||document.activeElement===document.body;
    const controller=new AbortController();
    active.current=controller;
    const timeout=window.setTimeout(()=>{
      if(active.current!==controller||controller.signal.aborted)return;
      active.current=null;
      controller.abort();
      if(action==="preview"){
        focusAfter.current="field";
        setError("Appointment lookup timed out. Your code is still entered. Review it again.");
      }else if(reviewedToken!==undefined){
        // Dropping the wait does not mean the server withdrew the action.
        focusReceipt.current=focusStayed();
        markUnconfirmed(reviewedToken);
      }
      setBusy(false);
    },action==="preview"?previewTimeoutMs:actionTimeoutMs);
    setBusy(true);
    setError("");
    setCamera(false);setCameraNote("");setResult(null);
    const options={method:"POST",sessionRef,tenant,body:{code:scanned.trim(),...(action==="start"?{start_service:true}:{})},signal:controller.signal};
    try{
      if(action!=="preview"&&reviewedToken!==undefined){
        const response=await request<unknown>(apiBase,endpoint,options);
        if(controller.signal.aborted)return;
        const booking=readReceipt(response,reviewedToken,action==="start"?"serving":"checked_in");
        focusReceipt.current=focusStayed();
        if(!booking){markUnconfirmed(reviewedToken);return;}
        setCode("");
        setPreview(null);
        setResult(booking);
        onCheckedIn();
      }else{
        const result=await request<unknown>(apiBase,`${endpoint}/preview`,options);
        if(!controller.signal.aborted)setPreview(previewVisit(result));
      }
    }catch(failure){
      if(controller.signal.aborted)return;
      if(failure instanceof ApiFailure&&failure.status===401){onExpired();return;}
      if(action!=="preview"&&reviewedToken!==undefined&&(!(failure instanceof ApiFailure)||failure.status>=500)){
        focusReceipt.current=focusStayed();
        markUnconfirmed(reviewedToken);
        return;
      }
      if(focusStayed()){
        focusAfter.current="error";
        actionErrorTrigger.current=trigger??null;
      }
      if(failure instanceof ApiFailure&&failure.code==="CHECK_IN_UNAVAILABLE"){
        setCode("");
        setPreview(null);
        if(focusStayed())focusAfter.current="field";
      }
      setError(failure instanceof Error?failure.message:"Unable to update this appointment.");
    }finally{
      window.clearTimeout(timeout);
      if(active.current===controller)active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  function closeCamera(reason?:string){
    const current=document.activeElement;
    if(current===document.body||cameraPanel.current?.contains(current)){
      focusAfter.current=reason?"field":"camera";
    }
    setCamera(false);setCameraNote(reason??"");
  }

  function reset(){
    setCode("");setPreview(null);setError("");setCameraNote("");setResult(null);setUnconfirmed(null);
    window.requestAnimationFrame(()=>field.current?.focus());
  }

  return <section aria-labelledby={id} className={"sq-panel "+styles.panel}>
    <header className={styles.heading}><span><QrCode size={22} aria-hidden="true"/></span><div>
      <p className="sq-kicker">Appointment arrivals</p><h3 id={id}>Appointment QR at reception</h3>
      <p>Scan the customer’s QR, review their visit, then confirm what happens next.</p>
    </div></header>
    <ol className={styles.steps} aria-label="QR check-in steps">
      {["Scan code","Review visit","Confirm arrival"].map((label,i)=><li key={label}
        aria-current={(result||unconfirmed!==null?2:preview?1:0)===i?"step":undefined}><span>{i+1}</span>{label}</li>)}
    </ol>
    {!preview&&!result&&unconfirmed===null&&<div className={styles.entry}>
      {camera?<div ref={cameraPanel} className={styles.camera} onKeyDown={event=>{
        if(event.key==="Escape"){event.preventDefault();closeCamera();}
      }}><AppointmentQrCamera onClose={closeCamera}
        onCode={read=>{setCode(read);void submit("preview",read);}}/></div>:<>
        <div className={styles.intro}><div><strong>Scan with this device</strong><p>Read the QR live. No photo or upload.</p></div>
          <button type="button" ref={cameraButton} className="sq-primary" disabled={busy} onClick={()=>{setCamera(true);setCameraNote("");setError("");}}>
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
      <p className={styles.reviewState}>Reviewed as <strong>Confirmed</strong>. Reviewing the code does not record arrival.</p>
      <div role="group" aria-labelledby={id+"-arrival-action"} className={styles.choices}>
        <h5 id={id+"-arrival-action"} className={styles.choiceHeading}>Is the professional ready?</h5>
        <div><button type="button" className="sq-primary" aria-describedby={id+"-serving"} aria-disabled={busy} onClick={event=>{if(!busy)void submit("start",code,event.currentTarget);}}>Start appointment</button>
          <p id={id+"-serving"}>Marks the visit <strong>Serving</strong>. Use when the appointment is due and the professional is ready.</p></div>
        <div><button type="button" className="sq-outline" aria-describedby={id+"-checked-in"} aria-disabled={busy} onClick={event=>{if(!busy)void submit("check_in",code,event.currentTarget);}}>Check in only</button>
          <p id={id+"-checked-in"}>Marks the customer <strong>Checked in</strong>, not Serving. Start the visit later from Reservations.</p></div>
      </div>
      {busy&&<p role="status">Updating visit…</p>}
      <button type="button" className="sq-outline" disabled={busy} onClick={reset}>Clear code</button>
    </div>}
    {result&&<div className={styles.receipt}><CheckCircle2 size={23} aria-hidden="true"/><div className={styles.entry}>
      <p role="status" ref={success} tabIndex={-1}><strong>{tokenLabel(result.token_number)} {result.status==="serving"?"appointment started.":"checked in."}</strong></p>
      <p>{result.status==="serving"?"This visit is now Serving. Track or complete it in Reservations.":"Arrival recorded. Service hasn’t started. Start the visit from Reservations when the professional is ready."}</p>
      <div className={styles.intro}><button type="button" className="sq-primary" onClick={()=>onOpenReservations(result.token_number)}>Open Reservations</button>
        <button type="button" className="sq-outline" onClick={reset}>Scan next</button></div>
    </div></div>}
    {unconfirmed!==null&&<section className={styles.unconfirmed} aria-labelledby={id+"-unconfirmed"}>
      <h4 ref={recovery} tabIndex={-1} id={id+"-unconfirmed"}>Check the visit status</h4>
      <p><strong className={styles.recoveryReference}>{tokenLabel(unconfirmed)}</strong></p>
      <p>We couldn’t confirm the last action.</p>
      <p>Check Reservations before trying this code again.</p>
      <div className={styles.intro}>
        <button type="button" className="sq-primary" onClick={()=>onOpenReservations(unconfirmed)}>Check Reservations</button>
        <button type="button" className="sq-outline" onClick={reset}>Scan another code</button>
      </div>
    </section>}
    {error&&<p ref={alert} tabIndex={-1} role="alert" className="sq-error">{error}</p>}
    {!result&&unconfirmed===null&&<p className={styles.fallback}>No QR? <button type="button" onClick={()=>onOpenReservations()}>Open Reservations</button> for manual check-in.</p>}
  </section>;
}
