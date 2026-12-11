"use client";
import {useEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,catalogDayPath,formatTime,localDate,request,serviceKey,tokenLabel} from "../../lib/schedule-api";
import type {Booking,Session,Slot} from "../../lib/schedule-api";
import {deadlineFieldValue,resolveBookingDeadline} from "./business-local-deadline";
import styles from "./reschedule.module.css";

const availabilityTimeoutMs=10_000;

type DeadlineParts={date:string;time:string};
type DeadlineDraft={kind:"edit";parts:DeadlineParts}|{kind:"clear"};

export function RescheduleDialog({booking,session,onClose,onChanged,onExpired}:{
  booking:Booking;session:Session;onClose:()=>void;onChanged:(next:Booking)=>void;onExpired:()=>void;
}){
  const original=booking.slot;
  const today=localDate(new Date().toISOString(),original.timezone);
  const [day,setDay]=useState(()=>localDate(original.starts_at,original.timezone));
  const [options,setOptions]=useState<Slot[]>([]);
  const [selected,setSelected]=useState("");
  const [editedDeadline,setEditedDeadline]=useState<DeadlineDraft|null>(null);
  const [risk,setRisk]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [loadError,setLoadError]=useState("");
  const [reload,setReload]=useState(0);
  const [retryFocused,setRetryFocused]=useState(false);
  const modal=useRef<HTMLDialogElement>(null);
  const deadlineDate=useRef<HTMLInputElement>(null);
  const requestKey=useRef<{body:string;key:string}|null>(null);
  const submitLock=useRef(false);
  useEffect(()=>{const el=modal.current;el?.showModal();return()=>el?.close();},[]);
  useEffect(()=>{
    if(!day||day<today)return;
    const ctrl=new AbortController();
    const timer=window.setTimeout(()=>{
      if(ctrl.signal.aborted)return;
      ctrl.abort();
      setOptions([]);
      setLoadError("Availability lookup timed out. Your date is still selected. Retry availability.");
      setLoading(false);
    },availabilityTimeoutMs);
    void request<Slot[]>(apiBase,catalogDayPath(original.tenant_id,day),{signal:ctrl.signal}).then(rows=>{
      if(!ctrl.signal.aborted)setOptions(rows.filter(s=>s.available&&s.id!==original.id&&s.tenant_id===original.tenant_id&&serviceKey(s)===serviceKey(original)));
    }).catch(()=>{
      if(!ctrl.signal.aborted)setLoadError("Could not load available times. Try again.");
    }).finally(()=>{window.clearTimeout(timer);if(!ctrl.signal.aborted)setLoading(false);});
    return()=>{window.clearTimeout(timer);ctrl.abort();};
  },[original,day,today,reload]);
  const next=options.find(slot=>slot.id===selected);
  const timezone=next?.timezone??original.timezone;
  const existingInstant=booking.deadline===null?null:Date.parse(booking.deadline);
  const [originalDate="",originalTime=""]=(existingInstant===null?"":deadlineFieldValue(existingInstant,timezone)).split("T");
  const deadline=editedDeadline?.kind==="edit"?editedDeadline.parts:
    editedDeadline?.kind==="clear"?{date:"",time:""}:{date:originalDate,time:originalTime};
  const hasDeadline=editedDeadline===null?booking.deadline!==null:editedDeadline.kind==="edit";
  const deadlineIncomplete=editedDeadline?.kind==="edit"&&(!deadline.date||!deadline.time);
  const deadlineInstant=editedDeadline===null?existingInstant:editedDeadline.kind==="clear"||deadlineIncomplete
    ?null:resolveBookingDeadline(deadline.date+"T"+deadline.time,timezone);
  function editDeadline(part:keyof DeadlineParts,value:string){
    setEditedDeadline({kind:"edit",parts:{...deadline,[part]:value}});setRisk(false);setError("");
  }
  async function submit(){
    if(!next||loading||busy||submitLock.current||deadlineIncomplete)return;
    setError("");
    if(hasDeadline&&(deadlineInstant===null||!Number.isFinite(deadlineInstant))){
      setError("Enter a valid finish-by date and time in the business timezone, or clear it.");return;
    }
    if(deadlineInstant!==null&&deadlineInstant<=Date.parse(next.starts_at)){
      setError("The finish-by time must be after the new start. You can change or clear it.");return;
    }
    const body={slot_id:next.id,expected_version:booking.version,deadline:deadlineInstant===null?null:new Date(deadlineInstant).toISOString(),accept_risk:hasDeadline&&risk};
    const fingerprint=JSON.stringify(body);
    if(requestKey.current?.body!==fingerprint)requestKey.current={body:fingerprint,key:crypto.randomUUID()};
    submitLock.current=true;setBusy(true);
    try{
      const updated=await request<Booking>(apiBase,`/schedule/bookings/${encodeURIComponent(booking.id)}/reschedule`,{
        sessionRef:session.session_id,method:"POST",key:requestKey.current.key,body,
      });
      onChanged(updated);
    }catch(e){
      if(e instanceof ApiFailure&&e.status===401){onExpired();onClose();return;}
      setError(e instanceof Error?e.message:"Could not confirm the change. Try again with the same selection.");
    }finally{submitLock.current=false;setBusy(false);}
  }
  function close(){
    if(busy)return;
    modal.current?.close();
    onClose();
  }
  return <dialog ref={modal} className={"sq-sheet wf-booking-sheet wf-premium-sheet "+styles.sheet} aria-label="Change appointment time"
    onCancel={event=>{event.preventDefault();close();}}>
    <div className={styles.toolbar}>
      <h2>Change appointment time</h2>
      <button type="button" className="sq-outline" aria-label="Close rescheduling" disabled={busy} onClick={close}>Close</button>
    </div>
    <section className={styles.content}>
      <p>{original.service} at {original.business}</p>
      <p>Current booking {tokenLabel(booking.token_number)}: {formatTime(original.starts_at,original.timezone)}{original.branch_name?" at "+original.branch_name:""}.</p>
      <p>Your current time stays booked unless a new time is confirmed. A successful change issues a new booking reference.</p>
      <form className="sq-form" onSubmit={e=>{e.preventDefault();void submit();}}>
        <label>New appointment date<input type="date" required min={today} value={day} disabled={busy} onChange={e=>{
          const value=e.target.value;setDay(value);setSelected("");setOptions([]);setEditedDeadline(null);setError("");setLoadError("");setLoading(!!value&&value>=today);setRisk(false);
        }}/></label>
        {loading?<p role="status">Loading available times.</p>:loadError?<p role="alert">{loadError}</p>:
          day&&options.length===0?<p>No replacement times for that date. Choose another day.</p>:null}
        {(loadError||retryFocused)&&<button type="button" className="sq-outline" aria-disabled={busy||loading}
          onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
          onClick={()=>{if(!busy&&!loading){setLoadError("");setLoading(true);setReload(n=>n+1);}}}>Retry availability</button>}
        {!loading&&options.length>0&&<label>New appointment time<select required value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setEditedDeadline(null);setRisk(false);setError("");}}>
          <option value="">Select a time</option>
          {options.map(s=><option key={s.id} value={s.id}>{formatTime(s.starts_at,s.timezone)} · {s.professional}{s.branch_name?" · "+s.branch_name:""}</option>)}
        </select></label>}
        <fieldset className={styles.deadlineFields} disabled={busy||!next}>
          <legend>Optional finish-by deadline</legend>
          <p>Business time: {timezone.replaceAll("_"," ")}</p>
          <div className={styles.deadlineInputs}>
            <label>Finish-by date<input ref={deadlineDate} type="date" value={deadline.date} onChange={e=>editDeadline("date",e.target.value)}/></label>
            <label>Finish-by time<input type="time" value={deadline.time} onChange={e=>editDeadline("time",e.target.value)}/></label>
          </div>
          {deadlineIncomplete&&<p role="status">Enter both a date and a time, or clear the deadline.</p>}
          {hasDeadline&&<button type="button" className="sq-outline" onClick={()=>{deadlineDate.current?.focus();setEditedDeadline({kind:"clear"});setRisk(false);setError("");}}>Clear finish-by time</button>}
        </fieldset>
        {next&&hasDeadline&&!deadlineIncomplete&&<label className="sq-check"><input type="checkbox" checked={risk} disabled={busy} onChange={e=>setRisk(e.target.checked)}/>Accept that the visit may finish after my deadline</label>}
        {error&&<p role="alert" className="sq-error">{error}</p>}
        <button type="submit" className="sq-primary" disabled={busy||loading||!next||deadlineIncomplete}>{busy?"Confirming...":"Confirm new time"}</button>
      </form>
    </section>
  </dialog>;
}
