import {useEffect, useId, useImperativeHandle, useRef, useState} from "react";
import type {ReactNode, Ref} from "react";
import {apiBase, request, tokenLabel} from "../../lib/schedule-api";
import type {Booking} from "../../lib/schedule-api";
import styles from "./reservation-lookup.module.css";

function positiveReference(value:string):number|null{
  const match=/^(?:WF-)?([0-9]{1,16})$/i.exec(value.trim());
  if(!match)return null;
  const reference=Number(match[1]);
  return reference>0&&Number.isSafeInteger(reference)?reference:null;
}

type Lookup = {phase:"idle"|"editing"|"loading"|"failed"|"timedOut"}|{phase:"ready";booking:Booking|null};

export const reservationReferenceInputId="reservation-reference-input";

export type ReservationLookupHandle={revealVerifiedRow:(row:Booking)=>void};

export function ReservationLookup({bookings,renderBooking,tenant,sessionRef,boardAvailable,initialReference,ref}:{
  ref?:Ref<ReservationLookupHandle>;bookings:Booking[];renderBooking:(row:Booking,readOnly:boolean)=>ReactNode;tenant:string;sessionRef?:string;boardAvailable:boolean;initialReference?:number;
}){
  const help=useId();
  const readOnlyHelp=useId();
  const [draft,setDraft]=useState(()=>initialReference===undefined?"":tokenLabel(initialReference));
  const [progress,setProgress]=useState("all");
  const loadedHint=useId();
  const [lookup,setLookup]=useState<Lookup>(()=>({phase:initialReference===undefined?"idle":"editing"}));
  const [invalid,setInvalid]=useState(false);
  const activeRequest=useRef<AbortController|null>(null);
  const input=useRef<HTMLInputElement>(null);
  const submit=useRef<HTMLButtonElement>(null);
  const resultHeading=useRef<HTMLHeadingElement>(null);
  const focusFrom=useRef<Element|null>(null);
  const revealFocus=useRef(false);
  useImperativeHandle(ref,()=>({revealVerifiedRow(row){
    activeRequest.current?.abort();
    activeRequest.current=null;
    focusFrom.current=null;
    revealFocus.current=true;
    setDraft(tokenLabel(row.token_number));
    setInvalid(false);
    setLookup({phase:"ready",booking:row});
  }}),[]);
  useEffect(()=>()=>{activeRequest.current?.abort();activeRequest.current=null;},[]);
  useEffect(()=>{
    const origin=focusFrom.current;
    focusFrom.current=null;
    const reveal=revealFocus.current;
    revealFocus.current=false;
    if(lookup.phase==="ready"&&lookup.booking&&(reveal||origin&&document.activeElement===origin))
      resultHeading.current?.focus();
  },[lookup]);
  const found=lookup.phase==="ready"?lookup.booking:null;
  const onBoard=found?bookings.find(row=>row.id===found.id):undefined;
  const current=found&&onBoard&&onBoard.version>=found.version?onBoard:undefined;
  const readOnlyNote=!found?null:!boardAvailable
    ?"The reservations board isn’t ready. You can read this result, but service actions stay paused until the board is current."
    :current?null:onBoard
    ?"This result is newer than the reservations board. Select Refresh to check the latest version before taking action."
    :"This result is not on the current reservations board. Service actions aren’t available here.";
  const boardRows=progress==="all"?bookings:bookings.filter(row=>row.status===progress);
  const visible=lookup.phase==="idle"?boardRows:found?[current??found]:[];

  async function find(){
    const number=positiveReference(draft);
    setInvalid(number===null);
    if(number===null){
      input.current?.focus();
      return;
    }
    if(!sessionRef||!tenant||activeRequest.current)return;
    const origin=document.activeElement;
    const controller=new AbortController();
    const {signal}=controller;
    activeRequest.current=controller;
    setLookup({phase:"loading"});
    const timer=window.setTimeout(()=>{
      if(activeRequest.current!==controller)return;
      activeRequest.current=null;
      controller.abort();
      setLookup({phase:"timedOut"});
    },10000);
    try{
      const rows=await request<Booking[]>(apiBase,`/schedule/reception-bookings?token_number=${number}`,{sessionRef,tenant,signal});
      if(signal.aborted||activeRequest.current!==controller)return;
      if(!Array.isArray(rows)||rows.length>1||rows.some(row=>row?.slot?.tenant_id!==tenant||row.token_number!==number))
        throw new Error("Invalid lookup response");
      if(rows.length===1&&(origin===input.current||origin===submit.current))focusFrom.current=origin;
      setLookup({phase:"ready",booking:rows[0]??null});
    }catch{
      if(!signal.aborted&&activeRequest.current===controller)setLookup({phase:"failed"});
    }finally{
      window.clearTimeout(timer);
      if(activeRequest.current===controller)activeRequest.current=null;
    }
  }

  function clearLookup(){
    activeRequest.current?.abort();
    activeRequest.current=null;
    setDraft("");
    setLookup({phase:"idle"});
    setInvalid(false);
  }

  function edit(value:string){
    if(!value.trim()){
      clearLookup();
      return;
    }
    if(lookup.phase!=="idle"&&positiveReference(value)!==positiveReference(draft)){
      activeRequest.current?.abort();
      activeRequest.current=null;
      setLookup({phase:"editing"});
    }
    setDraft(value);
    setInvalid(false);
  }

  return <>
    <form className={`sq-form ${styles.form}`} onSubmit={event=>{event.preventDefault();void find();}}>
      <label>Booking reference
        <input id={reservationReferenceInputId} ref={input} type="search" value={draft} maxLength={21} placeholder="WF-0001"
          aria-describedby={help} aria-invalid={invalid} onChange={event=>edit(event.target.value)}/>
      </label>
      <small id={help}>Find an exact reference, including older bookings for the selected business.</small>
      <div className="sq-actions">
        <button ref={submit} className="sq-outline" type="submit" disabled={!sessionRef||!tenant} aria-disabled={lookup.phase==="loading"}>Find booking</button>
        {(draft||lookup.phase!=="idle")&&<button className="sq-outline" type="button" onClick={()=>{
          clearLookup();input.current?.focus();
        }}>Clear lookup</button>}
      </div>
      {invalid&&<p role="alert" className="sq-error">Enter a booking reference such as WF-0001 or 1.</p>}
    </form>
    {lookup.phase==="editing"&&!invalid&&<p role="status">Select Find booking to check the new reference.</p>}
    {lookup.phase==="loading"&&<p role="status">Looking up the booking…</p>}
    {lookup.phase==="failed"&&<p role="alert" className="sq-error">Could not look up this booking. Try again.</p>}
    {lookup.phase==="timedOut"&&<p role="alert" className={`sq-error ${styles.timeout}`}>
      Booking lookup timed out. Your reference is still entered. Select Find booking to try again.
    </p>}
    {lookup.phase==="ready"&&<p role="status">{lookup.booking?"1 matching booking.":"No matching reference for this business."}</p>}
    {lookup.phase==="idle"&&boardAvailable&&bookings.length>0&&<div className={styles.progress}>
      <label>Show loaded reservations
        <select value={progress} aria-describedby={loadedHint} onChange={event=>setProgress(event.target.value)}>
          <option value="all">All loaded reservations</option>
          <option value="confirmed">Confirmed</option>
          <option value="checked_in">Checked in</option>
          <option value="serving">In service</option>
          <option value="completed">Completed</option>
        </select>
      </label>
      <p id={loadedHint}>Filters the latest loaded bookings only (up to 100). Use the exact reference to find an older booking.</p>
      {progress!=="all"&&<p role="status">{boardRows.length
        ?`${boardRows.length} matching loaded ${boardRows.length===1?"reservation":"reservations"}.`
        :"No loaded reservations match this status."}</p>}
    </div>}
    {lookup.phase==="idle"&&boardAvailable&&!bookings.length&&<p>No appointments recorded.</p>}
    {found&&<h3 ref={resultHeading} className={styles.resultHeading} tabIndex={-1} aria-describedby={readOnlyNote?readOnlyHelp:undefined}>
      Booking result
    </h3>}
    {readOnlyNote&&<p id={readOnlyHelp} role="status" className={styles.resultNote}>{readOnlyNote}</p>}
    <div className="sq-list">{visible.map(row=>renderBooking(row,Boolean(found&&!current)))}</div>
  </>;
}
