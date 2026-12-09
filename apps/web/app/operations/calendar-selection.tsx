"use client";

import { useId, useRef, useState } from "react";
import { currentCalendarCandidate, selectCalendarCandidate } from "./calendar-selection-model";
import type { CalendarSource, CalendarCandidate, CalendarSelection } from "./calendar-selection-model";
import styles from "./calendar-selection.module.css";

/** Standalone preview only. The integration owner must supply server-validated candidates
 * and handle proposal submission separately; this component never writes. */
export function CalendarSelectionPreview({source,candidates,disabled,onReview,initialCandidateId}:{
  source:CalendarSource;candidates:CalendarCandidate[];disabled:boolean;
  onReview:(selection:CalendarSelection|null)=>void;initialCandidateId?:string;
}){
  const heading=useId();
  const instructions=useId();
  const localDrag=useRef<string|null>(null);
  const [selection,setSelection]=useState<CalendarSelection|null>(()=>initialCandidateId?selectCalendarCandidate(source,candidates,initialCandidateId):null);
  const [reviewed,setReviewed]=useState<CalendarSelection|null>(null);
  const candidate=currentCalendarCandidate(source,candidates,selection);
  const accepted=currentCalendarCandidate(source,candidates,reviewed);
  const isReviewed=Boolean(candidate&&accepted&&candidate.id===accepted.id);
  const uniqueCandidates=candidates.filter(item=>candidates.filter(other=>other.id===item.id).length===1);
  const dragKey=JSON.stringify([source.id,source.version]);
  function choose(id:string){
    setSelection(selectCalendarCandidate(source,candidates,id));
    setReviewed(null);
    onReview(null);
  }
  function clear(){setSelection(null);setReviewed(null);onReview(null);}
  return <section className={styles.root} aria-labelledby={heading}>
    <h3 id={heading}>Review an alternative appointment</h3>
    <p id={instructions}>Choose a candidate with a button, or drag the original appointment onto a candidate. This preview does not change the booking.</p>
    <div className={styles.source} draggable={!disabled} onDragStart={event=>{
      localDrag.current=dragKey;
      event.dataTransfer.effectAllowed="copy";
      // A marker only: do not expose appointment identifiers or customer data to external drop targets.
      event.dataTransfer.setData("application/x-winterfell-calendar-preview","preview");
    }} onDragEnd={()=>{localDrag.current=null;}}>
      <strong>Original confirmed appointment</strong><p>{source.label}</p>
    </div>
    <fieldset disabled={disabled} className={styles.candidates} aria-describedby={instructions}>
      <legend>Candidate alternatives</legend>
      {!uniqueCandidates.length&&<p>No candidate alternatives to preview.</p>}
      {uniqueCandidates.map(item=><button type="button" key={item.id} className={styles.candidate}
        disabled={!item.selectable} aria-pressed={candidate?.id===item.id}
        onClick={()=>choose(item.id)}
        onDragOver={event=>{if(item.selectable&&localDrag.current===dragKey){event.preventDefault();event.dataTransfer.dropEffect="copy";}}}
        onDrop={event=>{event.preventDefault();if(item.selectable&&localDrag.current===dragKey){choose(item.id);}localDrag.current=null;}}>
        {item.label}{!item.selectable&&<small>Unavailable for preview</small>}
      </button>)}
    </fieldset>
    <div className={styles.preview} aria-live="polite">
      {candidate?<><strong>Proposed alternative (not confirmed)</strong><p>{candidate.label}</p>
        <p>{isReviewed?"Selection reviewed. No booking has changed.":"Availability and conflicts require server validation. Customer consent is still required."}</p></>:
        <p>{selection?"The selected alternative changed or is unavailable. Select again.":"Choose an alternative to review."}</p>}
    </div>
    <div className={styles.actions}>
      <button type="button" className="sq-outline" disabled={disabled||!selection} onClick={clear}>Clear selection</button>
      <button type="button" className="sq-primary" disabled={disabled||!candidate||isReviewed} onClick={()=>{setReviewed(selection);onReview(selection);}}>Review selection</button>
    </div>
  </section>;
}
