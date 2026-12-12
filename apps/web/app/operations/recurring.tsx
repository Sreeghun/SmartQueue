"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { SlotAssignmentFields, slotAssignment } from "./slot-assignment";
import { apiBase, ApiFailure, formatTime, localDate, request } from "../../lib/schedule-api";
import styles from "./recurring.module.css";
import type { Professional, RecurringRule, Service, Session, Tenant } from "../../lib/schedule-api";

const endpoint="/schedule/recurring";
const weekdayNames=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const date=(value:unknown)=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const clock=(value:unknown)=>typeof value==="string"&&/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/.test(value);
const counter=(value:unknown,min=0,max=Number.MAX_SAFE_INTEGER)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;
const identifier=(value:unknown)=>typeof value==="string"&&value.length>0&&value.length<=64;
function isRule(value:unknown):value is RecurringRule{
  if(typeof value!=="object"||value===null)return false;
  const r=value as Partial<RecurringRule>;
  return identifier(r.id)&&identifier(r.professional_id)&&identifier(r.service_id)&&
    (r.branch_id==null||identifier(r.branch_id))&&(r.resource_id==null||identifier(r.resource_id))&&
    date(r.first_date)&&clock(r.opens)&&clock(r.closes)&&(r.break_start===null||clock(r.break_start))&&
    (r.break_end===null||clock(r.break_end))&&Array.isArray(r.weekdays)&&r.weekdays.length>=1&&r.weekdays.length<=7&&
    r.weekdays.every(value=>counter(value,0,6))&&Array.isArray(r.closed_dates)&&r.closed_dates.length<=60&&r.closed_dates.every(date)&&
    counter(r.buffer_min,0,120)&&counter(r.walk_in_every,0,30)&&counter(r.horizon_days,7,60)&&
    typeof r.active==="boolean"&&typeof r.next_refresh_at==="string"&&Number.isFinite(Date.parse(r.next_refresh_at))&&
    [r.created,r.existing,r.conflicts,r.skipped_days].every(value=>counter(value));
}
const sameRule=(row:RecurringRule,expected:RecurringRule)=>row.id===expected.id&&
  row.professional_id===expected.professional_id&&row.service_id===expected.service_id;
const revisionOf=(r:RecurringRule)=>JSON.stringify([r.id,r.professional_id,r.service_id,r.active,r.branch_id,r.resource_id,r.first_date,r.opens,r.closes,
  r.weekdays,r.break_start,r.break_end,r.buffer_min,r.walk_in_every,r.horizon_days,r.closed_dates]);

export function RecurringStudio({session,tenant,services,professionals,onChanged}:{session:Session;tenant:Tenant;services:Service[];professionals:Professional[];onChanged:()=>void}) {
  const [rules,setRules]=useState<RecurringRule[]>([]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [reading,setReading]=useState(false);
  const [checkingRevision,setCheckingRevision]=useState(false);
  const [phase,setPhase]=useState<"loading"|"ready"|"failed"|"denied">("loading");
  const [hasSnapshot,setHasSnapshot]=useState(false);
  const [first,setFirst]=useState("");
  const [editing,setEditing]=useState<RecurringRule|null>(null);
  const [review,setReview]=useState<{rule:RecurringRule;action:"resume"|"stop"}|null>(null);
  const reviewTrigger=useRef<HTMLButtonElement|null>(null);
  const keep=useRef<HTMLButtonElement>(null);
  const [draftRevision,setDraftRevision]=useState(0);
  const editorHeading=useRef<HTMLHeadingElement>(null);
  const focusFreshEditor=useRef(false);
  const operation=useRef<AbortController|null>(null);
  const needsReview=useRef(false);
  const check=useRef<HTMLButtonElement>(null);
  const moveFocus=useRef(false);
  const read=useCallback(async(signal:AbortSignal)=>{
    const data=await request<unknown>(apiBase,endpoint,{sessionRef:session.session_id,tenant:tenant.id,signal});
    if(signal.aborted)return;
    if(!Array.isArray(data)||data.length>100||!data.every(isRule)||new Set(data.map(r=>r.id)).size!==data.length)
      throw new Error("Invalid rolling rules");
    setRules(data);setHasSnapshot(true);setPhase("ready");setError("");
    return data;
  },[session.session_id,tenant.id]);
  const failRead=useCallback((cause:unknown)=>{
    if(cause instanceof ApiFailure&&[401,403,404].includes(cause.status)){
      setRules([]);setHasSnapshot(false);setEditing(null);setReview(null);setPhase("denied");
      setError("Rolling rules are not available to this session.");
    }else{
      setPhase("failed");setError("Could not check rolling rules. Refresh rules to try again.");
    }
  },[]);
  const refresh=useCallback(async(manual=false)=>{
    if(operation.current||(!manual&&needsReview.current))return;
    const controller=new AbortController();
    operation.current=controller;
    setCheckingRevision(true);
    if(manual)setReading(true);
    try{
      await read(controller.signal);
      if(manual&&needsReview.current&&!controller.signal.aborted){
        needsReview.current=false;
        setEditing(null);setDraftRevision(value=>value+1);
        setFirst(localDate(new Date().toISOString(),tenant.timezone));
        setNotice("Rules checked. Review the saved rules before making another change.");
      }
    }catch(cause){if(!controller.signal.aborted)failRead(cause);}
    finally{
      if(operation.current===controller)operation.current=null;
      if(!controller.signal.aborted){setCheckingRevision(false);if(manual)setReading(false);}
    }
  },[failRead,read,tenant.timezone]);
  useEffect(()=>{
    const timer=setTimeout(()=>{setFirst(localDate(new Date().toISOString(),tenant.timezone));void refresh();},0);
    const periodic=setInterval(()=>void refresh(),30000);
    return()=>{clearTimeout(timer);clearInterval(periodic);operation.current?.abort();operation.current=null;};
  },[refresh,tenant.timezone]);
  useEffect(()=>{
    if(busy||!moveFocus.current)return;
    moveFocus.current=false;
    if(document.activeElement===document.body)check.current?.focus({preventScroll:true});
  },[busy,error]);
  useLayoutEffect(()=>{if(review)keep.current?.focus();},[review]);
  useLayoutEffect(()=>{
    if(!focusFreshEditor.current)return;
    focusFreshEditor.current=false;
    editorHeading.current?.focus();
  },[draftRevision]);
  const writable=phase==="ready"&&!busy&&!reading;
  const savedEdit=editing?rules.find(row=>sameRule(row,editing)):undefined;
  const editCurrent=!editing||Boolean(savedEdit&&revisionOf(savedEdit)===revisionOf(editing));
  function reloadSavedDraft(){
    if(!savedEdit||editCurrent||!writable||checkingRevision||operation.current||needsReview.current)return;
    focusFreshEditor.current=true;
    setEditing(savedEdit);setFirst(savedEdit.first_date);
    setError("");setNotice("");
    setDraftRevision(value=>value+1);
  }
  async function write(path:string,method:"POST"|"PATCH",body:unknown,
    expected:(row:RecurringRule)=>boolean,message:(row:RecurringRule)=>string,reset=false){
    if(!writable||operation.current||needsReview.current)return;
    const controller=new AbortController();
    operation.current=controller;
    setBusy(true);setError("");setNotice("");
    try{
      const row=await request<unknown>(apiBase,path,{method,sessionRef:session.session_id,tenant:tenant.id,
        signal:controller.signal,...(body===undefined?{}:{body})});
      if(controller.signal.aborted)return;
      if(!isRule(row)||!expected(row))throw new Error("Invalid rule receipt");
      // A receipt never substitutes for the current tenant's rules.
      needsReview.current=true;
      let latest:RecurringRule[]|undefined;
      try{latest=await read(controller.signal);}
      catch(cause){if(!controller.signal.aborted){failRead(cause);moveFocus.current=true;}return;}
      if(controller.signal.aborted)return;
      needsReview.current=false;
      if(reset){setEditing(null);setDraftRevision(value=>value+1);setFirst(localDate(new Date().toISOString(),tenant.timezone));}
      onChanged();
      setNotice(latest?.some(current=>revisionOf(current)===revisionOf(row))?message(row):
        "Rules checked. Review the current policy before making another change.");
    }catch(cause){
      if(controller.signal.aborted)return;
      moveFocus.current=true;
      if(cause instanceof ApiFailure&&[401,403,404].includes(cause.status))failRead(cause);
      else if(cause instanceof ApiFailure&&cause.status===422)setError(cause.message);
      else{
        needsReview.current=true;setPhase("failed");
        setError("Could not confirm the change. Refresh rules before making another change.");
      }
    }finally{
      if(operation.current===controller)operation.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!writable||!editCurrent||operation.current)return;
    const form=e.currentTarget;
    const data=new FormData(form);
    const opens=String(data.get("opens")??""),closes=String(data.get("closes")??"");
    const breakStart=String(data.get("break_start")??""),breakEnd=String(data.get("break_end")??"");
    const weekdays=data.getAll("weekday").map(Number);
    const showIssue=(name:string,message:string)=>{
      setNotice("");setError(message);form.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
    };
    if(opens>=closes){showIssue("closes","Closing time must be after opening time on the same day.");return;}
    if(Boolean(breakStart)!==Boolean(breakEnd)){
      showIssue(breakStart?"break_end":"break_start","Enter both break times or leave both blank.");return;
    }
    if(breakStart&&(breakStart<opens||breakStart>=breakEnd||breakEnd>closes)){
      showIssue("break_start","Choose a break inside working hours, with its end after its start.");return;
    }
    if(!weekdays.length){showIssue("weekday","Select at least one working weekday.");return;}
    const closed=String(data.get("closed")??"").split(/[\s,]+/).filter(Boolean);
    if(closed.some(d=>!date(d))){showIssue("closed","Enter closure dates as YYYY-MM-DD, separated by commas.");return;}
    await write(editing?endpoint+"/"+encodeURIComponent(editing.id):endpoint,editing?"PATCH":"POST",
      {...slotAssignment(data),...(editing?{}:{professional_id:data.get("professional"),service_id:data.get("service")}),
        first_date:first,opens,closes,weekdays,
        break_start:breakStart||null,break_end:breakEnd||null,buffer_min:Number(data.get("buffer")),
        walk_in_every:Number(data.get("reserve")),horizon_days:Number(data.get("horizon")),closed_dates:closed},
      row=>editing?sameRule(row,editing)&&row.active===editing.active:row.professional_id===data.get("professional")&&row.service_id===data.get("service"),
      row=>`Rule saved · ${row.created} intervals added · ${row.conflicts} conflicts preserved.`,true);
  }
  const reviewedCurrent=!!review&&rules.some(row=>revisionOf(row)===revisionOf(review.rule));
  function dismissReview(){
    setReview(null);
    if(reviewTrigger.current?.isConnected&&!reviewTrigger.current.disabled)reviewTrigger.current.focus();
    else check.current?.focus();
  }
  function confirmChange(){
    if(!review||!writable||operation.current||!reviewedCurrent)return;
    const {rule,action}=review;
    setReview(null);
    check.current?.focus({preventScroll:true});
    void write(endpoint+"/"+encodeURIComponent(rule.id)+"/"+action,"POST",undefined,
      row=>sameRule(row,rule)&&row.active===(action==="resume"),
      ()=>action==="resume"?"Automatic generation resumed.":"Automatic generation stopped. Existing intervals remain.");
  }
  const candidates=professionals.filter(p=>!rules.some(r=>r.professional_id===p.id));
  return <section className="sq-section" id="recurring-schedule"><div className={`sq-section-head ${styles.heading}`}><div><p className="sq-kicker">Availability / automation</p><h2>Rolling schedule</h2></div><button type="button" ref={check} className="sq-outline" aria-disabled={busy||reading} onClick={()=>void refresh(true)}>Refresh rules</button></div>
    <div className={`sq-panel ${styles.studioCard}`}><p>Set one recurring service schedule per professional. WINTERFELL replenishes the rolling window while the backend is running. Existing slots and bookings are never changed; overlapping intervals are skipped.</p>
      {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status" className="sq-positive">{notice}</p>}
      {(phase==="loading"||reading)&&<p role="status">Checking authorized rules…</p>}
      {hasSnapshot&&<>
      {phase==="ready"&&!rules.length&&<p>No rolling rules yet.</p>}<div className="wf-rule-list">{rules.map(r=><article className="wf-rule-row" key={r.id}><div><strong>{professionals.find(p=>p.id===r.professional_id)?.name??"Professional"} · {services.find(s=>s.id===r.service_id)?.name??"Service"}</strong><p>{r.active?"Rolling availability active":"Stopped · existing intervals remain"} · {r.horizon_days}-day window</p><p className={styles.ruleHours}>Rule hours: {weekdayNames.filter((_,i)=>r.weekdays.includes(i)).join(", ")} · {r.opens.slice(0,5)}–{r.closes.slice(0,5)} ({tenant.timezone})</p><div className="wf-rule-metrics" role="group" aria-label="Last generation results"><span>{r.created} created</span><span>{r.existing} reused</span><span>{r.conflicts} conflicts</span><span>{r.skipped_days} DST days skipped</span></div>{r.active&&<small>Next refresh due {formatTime(r.next_refresh_at,tenant.timezone)}</small>}</div><div className="sq-actions"><button type="button" className="sq-outline" disabled={!writable} onClick={()=>{setEditing(r);setFirst(r.first_date);}}>Edit rule</button>{r.active?<button type="button" className="sq-outline" disabled={!writable} onClick={e=>{reviewTrigger.current=e.currentTarget;setReview({rule:r,action:"stop"});}}>Stop generation</button>:<button type="button" className="sq-outline" disabled={!writable} onClick={e=>{reviewTrigger.current=e.currentTarget;setReview({rule:r,action:"resume"});}}>Resume generation</button>}</div></article>)}</div>{review&&<section className="sq-form" aria-label="Review generation change"
        onKeyDown={e=>{if(e.key==="Escape"){e.preventDefault();dismissReview();}}}>
        <p><strong>{professionals.find(p=>p.id===review.rule.professional_id)?.name??"Professional"} · {services.find(s=>s.id===review.rule.service_id)?.name??"Service"}</strong></p>
        <p>{review.action==="resume"?"Resume automatic generation with this saved policy?":
          "Stop future automatic generation? Existing published slots and bookings will remain."}</p>
        {review.action==="resume"&&<dl className={styles.reviewPolicy} aria-label="Saved generation policy">
          <dt>Working hours</dt>
          <dd>{weekdayNames.filter((_,i)=>review.rule.weekdays.includes(i)).join(", ")} · {review.rule.opens.slice(0,5)}–{review.rule.closes.slice(0,5)} ({tenant.timezone})</dd>
          <dt>First date and rolling window</dt>
          <dd>{review.rule.first_date} · {review.rule.horizon_days} days</dd>
          <dt>Break and buffer</dt>
          <dd>{review.rule.break_start&&review.rule.break_end
            ?`${review.rule.break_start.slice(0,5)}–${review.rule.break_end.slice(0,5)} break`
            :"No scheduled break"} · {review.rule.buffer_min} min buffer</dd>
          <dt>Walk-in capacity</dt>
          <dd>{review.rule.walk_in_every?`Every ${review.rule.walk_in_every} intervals, one is reserved for walk-ins`:"No automatic walk-in reserve"}</dd>
          <dt>Closure dates</dt>
          <dd>{review.rule.closed_dates.length?review.rule.closed_dates.join(", "):"No closure dates set on this rule"}</dd>
        </dl>}
        {!reviewedCurrent&&<p role="status">This rule changed. Close the review and check the current rule.</p>}
        <div className="sq-actions"><button ref={keep} type="button" className="sq-outline" onClick={dismissReview}>Keep current rule</button>
          <button type="button" className="sq-primary" disabled={!writable||checkingRevision||!reviewedCurrent} onClick={confirmChange}>
            {review.action==="resume"?"Confirm resume":"Confirm stop"}</button></div></section>}
      <form key={(editing?.id??"new")+":"+draftRevision} className="sq-form" onSubmit={create}><h3 ref={editorHeading} className={styles.editorHeading}
        tabIndex={-1}>{editing?"Revise future generation":"New recurring rule"}</h3>
        {editing&&<p>Editing {professionals.find(p=>p.id===editing.professional_id)?.name??"Professional"} · {services.find(s=>s.id===editing.service_id)?.name??"Service"}</p>}
        <p>Revisions affect newly generated capacity only. Existing published slots and bookings remain unchanged. A stopped rule stays stopped until resumed. Enter times in {tenant.timezone}, the business time zone.</p>{editing&&<button type="button" className="sq-outline" onClick={()=>{setEditing(null);setFirst(localDate(new Date().toISOString(),tenant.timezone));}}>Cancel edit</button>}<div className="wf-form-grid">{!editing&&<><label>Professional<select name="professional" required><option value="">Choose</option>{candidates.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Service<select name="service" required><option value="">Choose</option>{services.filter(s=>s.active&&s.duration_min>=15).map(s=><option key={s.id} value={s.id}>{s.name} · {s.duration_min} min</option>)}</select></label></>}<SlotAssignmentFields sessionRef={session.session_id} tenant={tenant.id} initialBranch={editing?.branch_id??""} initialResource={editing?.resource_id??""}/><label>First date<input type="date" value={first} onChange={e=>setFirst(e.target.value)} required/></label><label>Rolling window (days)<input name="horizon" type="number" min={7} max={60} defaultValue={editing?.horizon_days??31} required/></label><label>Opens<input name="opens" type="time" defaultValue={editing?.opens.slice(0,5)??"09:00"} required/></label><label>Closes<input name="closes" type="time" defaultValue={editing?.closes.slice(0,5)??"17:00"} required/></label><label>Break begins<input name="break_start" type="time" defaultValue={editing?(editing.break_start?.slice(0,5)??""):"13:00"}/></label><label>Break ends<input name="break_end" type="time" defaultValue={editing?(editing.break_end?.slice(0,5)??""):"14:00"}/></label><label>Buffer (minutes)<input name="buffer" type="number" min={0} max={120} defaultValue={editing?.buffer_min??10} required/></label><label>Every Nth interval for walk-ins<input name="reserve" type="number" min={0} max={30} defaultValue={editing?.walk_in_every??4} required/></label></div><fieldset><legend>Working weekdays</legend><div className="wf-weekdays">{weekdayNames.map((d,i)=><label key={d} className="sq-check"><input name="weekday" type="checkbox" value={i} defaultChecked={editing?editing.weekdays.includes(i):i<5}/>{d}</label>)}</div></fieldset><label>Closure dates (optional, YYYY-MM-DD, comma-separated)<textarea name="closed" defaultValue={editing?.closed_dates.join(", ")??""} rows={2} maxLength={800} placeholder="2027-01-01, 2027-01-14"/></label>{!editCurrent&&<div className={styles.draftRecovery}>
        <p role="status">{savedEdit?"The saved rule changed. This draft is kept for reference and cannot be saved.":
          "This rule is no longer in the current list. Keep the draft for reference or cancel to choose another rule."}</p>
        {savedEdit&&<button type="button" className="sq-outline" disabled={!writable||checkingRevision}
          onClick={reloadSavedDraft}>Load saved rule and discard this draft</button>}
      </div>}<button className="sq-primary" disabled={!writable||!editCurrent||!first||(!editing&&(!candidates.length||!services.some(s=>s.active&&s.duration_min>=15)))}>{busy?"Saving…":editing?"Save future policy":"Save and publish rolling availability"}</button></form></>}
    </div></section>;
}
