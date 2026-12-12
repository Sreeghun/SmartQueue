"use client";
import {useEffect,useEffectEvent,useId,useRef,useState} from "react";
import {apiBase,ApiFailure,localDate,request} from "../../lib/schedule-api";
import type {Session} from "../../lib/schedule-api";

import styles from "./appointment-closures.module.css";

type ClosureList={days:string[];timezone:string};
type Review={day:string;closed:boolean;timezone:string};
const endpoint="/schedule/appointment-closures";
const deadlineMs=10_000;
function civilDay(value:unknown):value is string {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith("0000-"))return false;
  const instant=new Date(value+"T00:00:00Z");
  return Number.isFinite(instant.getTime())&&instant.toISOString().slice(0,10)===value;
}
function verifiedList(value:unknown):ClosureList {
  const row=value as Partial<ClosureList>|null;
  if(!row||typeof row.timezone!=="string"||!row.timezone||!Array.isArray(row.days)||
    row.days.length>367||!row.days.every(civilDay)||new Set(row.days).size!==row.days.length)
    throw new Error("Appointment closure dates could not be verified.");
  try{new Intl.DateTimeFormat("en",{timeZone:row.timezone});}
  catch{throw new Error("Appointment closure timezone could not be verified.");}
  return {days:[...row.days].sort(),timezone:row.timezone};
}

export function AppointmentClosures({tenant,session,onChanged,onExpired}:{
  tenant:string;session:Session;onChanged:()=>void;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [reload,setReload]=useState(0);
  const [settledReload,setSettledReload]=useState(0);
  const [snapshot,setSnapshot]=useState<ClosureList|null>(null);
  const [today,setToday]=useState("");
  const [day,setDay]=useState("");
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [review,setReview]=useState<Review|null>(null);
  const reviewId=useId();
  const reviewHeading=useRef<HTMLHeadingElement>(null);
  const summary=useRef<HTMLElement>(null);
  const opener=useRef<HTMLButtonElement|null>(null);
  const closeTrigger=useRef<HTMLButtonElement>(null);
  const write=useRef<AbortController|null>(null);
  const sessionRef=session.session_id;
  const refreshing=reload!==settledReload;
  const loading=!snapshot&&!error;
  const alreadyClosed=Boolean(snapshot?.days.includes(day));
  const selectedClosureHelp=reviewId+"-selected-closure";
  const expireRead=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    if(!open||working)return;
    const ctrl=new AbortController();
    const timed=AbortSignal.timeout(deadlineMs);
    const signal=AbortSignal.any([ctrl.signal,timed]);
    void request<unknown>(apiBase,endpoint,{tenant,sessionRef,signal}).then(value=>{
      if(ctrl.signal.aborted)return;
      const data=verifiedList(value);
      if(signal.aborted)throw new Error("Appointment closure list timed out. Refresh to check again.");
      setSettledReload(reload);setSnapshot(data);setToday(localDate(new Date().toISOString(),data.timezone));setError("");
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      setSettledReload(reload);setSnapshot(null);
      if(e instanceof ApiFailure&&e.status===401){expireRead();return;}
      setError(timed.aborted?"Appointment closure list timed out. Refresh to check again.":e instanceof Error?e.message:"Could not load appointment closures.");
    });
    return()=>ctrl.abort();
  },[open,reload,sessionRef,tenant,working]);
  useEffect(()=>{
    if(review)reviewHeading.current?.focus();
  },[review]);
  function reviewDate(target:string,closed:boolean,source:HTMLButtonElement|null){
    if(!open||!snapshot||refreshing||write.current||!civilDay(target)||
      target<localDate(new Date().toISOString(),snapshot.timezone)||snapshot.days.includes(target)===closed)return;
    opener.current=source;
    setNotice("");setError("");
    setReview({day:target,closed,timezone:snapshot.timezone});
  }
  function dismissReview(restore:boolean){
    if(restore){
      const trigger=opener.current;
      if(trigger?.isConnected)trigger.focus();
      else summary.current?.focus();
    }
    setReview(null);opener.current=null;
  }
  async function change(){
    if(!open||!snapshot||refreshing||write.current||!review)return;
    const {day:target,closed,timezone}=review;
    if(timezone!==snapshot.timezone||target<localDate(new Date().toISOString(),timezone)||
      snapshot.days.includes(target)===closed){
      dismissReview(true);
      setError("The closure review is no longer current. Refresh the list and review the date again.");
      return;
    }
    const ctrl=new AbortController();
    write.current=ctrl;
    const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(deadlineMs)]);
    reviewHeading.current?.focus({preventScroll:true});
    setWorking(true);setNotice("");setError("");
    try{
      const result=await request<{day:string;closed:boolean}>(apiBase,closed?endpoint:endpoint+"/"+encodeURIComponent(target),{
        method:closed?"PUT":"DELETE",tenant,sessionRef,signal,...(closed?{body:{day:target}}:{}),
      });
      if(ctrl.signal.aborted)return;
      if(signal.aborted||!result||result.day!==target||result.closed!==closed)throw new Error("Closure receipt does not match the review.");
      if(document.activeElement===reviewHeading.current)summary.current?.focus({preventScroll:true});
      dismissReview(false);
      setSnapshot(old=>old?{...old,days:[...old.days.filter(d=>d!==result.day),...(result.closed?[result.day]:[])].sort()}:null);
      if(result.closed)setDay("");
      setNotice(result.closed?"Date closed for new appointments.":"Date reopened for new appointments.");
      onChanged();
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      if(document.activeElement===reviewHeading.current)summary.current?.focus({preventScroll:true});
      dismissReview(false);
      setSnapshot(null);
      setReload(n=>n+1);
      setNotice("The change was not confirmed. Check the refreshed dates before trying again.");

    }finally{
      if(write.current===ctrl)write.current=null;
      if(!ctrl.signal.aborted)setWorking(false);
    }
  }

  return <details className={`sq-panel wf-config-card ${styles.card}`} onToggle={e=>{
    setOpen(e.currentTarget.open);
    if(!e.currentTarget.open)dismissReview(false);
  }}>
    <summary ref={summary}>Appointment closures</summary>
    <p>Block new appointments on a holiday or closure day. Existing appointments stay booked. Walk-ins are not affected.</p>
    <button type="button" className="sq-outline" aria-disabled={loading||working||refreshing}
      onClick={()=>{if(!loading&&!working&&!refreshing){dismissReview(false);setReload(n=>n+1);}}}>Refresh appointment closures</button>
    {refreshing?<p role="status">Refreshing appointment closures.</p>:loading&&<p role="status">Loading appointment closures.</p>}
    {snapshot&&<>
      <form className="sq-form" onSubmit={e=>{e.preventDefault();reviewDate(day,true,closeTrigger.current);}}>
        <label>Close appointment date ({snapshot.timezone})<input type="date" required min={today||undefined} value={day} onChange={e=>setDay(e.target.value)}
          aria-describedby={alreadyClosed?selectedClosureHelp:undefined} disabled={working||refreshing} onInput={()=>{if(review)dismissReview(false);}}/></label>
        <button ref={closeTrigger} className="sq-outline" disabled={!day||working||refreshing||alreadyClosed}
          aria-expanded={review?.closed&&review.day===day} >Review date closure</button>
        {alreadyClosed&&<div className={styles.selectedClosure}>
          <p id={selectedClosureHelp} role="status">This date is already closed for new appointments.</p>
          <button type="button" className="sq-outline" disabled={working||refreshing||day<today}
            aria-expanded={review?.closed===false&&review.day===day}
            onClick={event=>reviewDate(day,false,event.currentTarget)}>Review reopening for this date</button>
        </div>}
      </form>
      {review&&<section className={styles.review} aria-labelledby={reviewId+"-heading"} aria-busy={working}>
        <h3 id={reviewId+"-heading"} ref={reviewHeading} tabIndex={-1}>{review.closed?"Review closure":"Review reopening"}</h3>
        <p className={styles.date}><strong>Business date</strong>
          <time dateTime={review.day}>{review.day}</time>
          <span>{review.timezone}</span>
        </p>
        <p>{review.closed?"New bookings stop for this date.":"Eligible times can be booked again."}
          {" "}Booked visits stay in place. Walk-ins are not affected.</p>
        <div className={styles.actions}>
          <button type="button" className="sq-primary" disabled={working||refreshing}
            onClick={()=>void change()}>{review.closed?"Confirm closure":"Confirm reopening"}</button>
          <button type="button" className="sq-outline" disabled={working} onClick={()=>dismissReview(true)}>Cancel review</button>
        </div>
        {working&&<p role="status">Saving appointment availability…</p>}
      </section>}
      {snapshot.days.length===0?<p>No upcoming appointment closures.</p>:<ul className={styles.days}>
        {snapshot.days.map(closed=><li key={closed}><time dateTime={closed}>{closed}</time>{" "}<button type="button" className="sq-outline" disabled={working||refreshing} aria-label={"Reopen "+closed} onClick={e=>reviewDate(closed,false,e.currentTarget)}>Reopen</button></li>)}
      </ul>}
    </>}
    {error&&!refreshing&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
