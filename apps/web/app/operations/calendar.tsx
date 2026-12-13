"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { formatTime, localDate, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Session, Slot, Tenant } from "../../lib/schedule-api";
import styles from "./calendar.module.css";
import {businessDay, calendarIntervals, intervalState, shiftCalendarDay, timeBand} from "./calendar-grid-model";
import {calendarMoveHint,moveSource} from "./calendar-move-model";
import type {MoveSource} from "./calendar-move-model";
import {currentRecoveryBooking,replacementMatchesRecovery} from "./recovery-proposal-selection";
import type {RecoveryProposalSelection} from "./recovery-proposal-selection";
import {ProposalDialog} from "./reschedule-proposal";

function label(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
}

export function OperationsCalendar({ slots, selectedDate, timezone, busy, loaded, loadStatus, onRetry, offset, onDayChange, onPageChange, onReserve, bookings, asOf, tenant, session, onExpired }: {
  slots: Slot[];
  bookings: Booking[]; asOf: number; tenant: Tenant; session: Session; onExpired: () => void;
  selectedDate: string;
  timezone: string;
  busy: boolean;
  loaded: boolean;
  loadStatus: "loading" | "available" | "unavailable";
  onRetry: () => void;
  offset: number;
  onDayChange: (day: string) => void;
  onPageChange: (offset: number) => void;
  onReserve: (slot: Slot) => void;
}) {
  const [firstDate, setFirstDate] = useState(() => selectedDate || localDate(new Date().toISOString(), timezone));
  const [capacity, setCapacity] = useState("all");
  const [view,setView]=useState<"week"|"day">("week");
  const dateStatusId=useId();
  const dates = Array.from({ length: 7 }, (_, index) => shiftCalendarDay(firstDate, index));
  const loadedDaySlots = loaded?calendarIntervals(slots,selectedDate,timezone,"all"):[];
  const daySlots = capacity==="all"?loadedDaySlots:loadedDaySlots.filter(slot=>slot.allocation===capacity);
  const pageNumber=Math.floor(offset/100)+1;
  const canPrevious=offset>0&&loadStatus!=="loading";
  const canNext=loaded&&slots.length>=100&&offset<5000;
  const emptyMessage=loadedDaySlots.length
    ?"No matches for this capacity filter on this page."
    :offset>0?"No intervals on this page. Check an earlier page.":"No loaded intervals for this date.";
  const [source,setSource]=useState<MoveSource|null>(null);
  const [proposal,setProposal]=useState<{hint:RecoveryProposalSelection;booking:Booking;target:Slot;invalidated:boolean}|null>(null);
  const [notice,setNotice]=useState("");
  const drag=useRef<MoveSource|null>(null);
  const result=useRef<HTMLParagraphElement>(null);
  const focusResult=useRef(false);
  useLayoutEffect(()=>{
    if(notice&&focusResult.current){
      focusResult.current=false;
      result.current?.focus();
    }
  },[notice]);
  const heading=useRef<HTMLHeadingElement>(null);
  const [retrying,setRetrying]=useState(false);
  const retryButton=useRef<HTMLButtonElement>(null);
  const selectedContext=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if(!retrying||loadStatus==="loading")return;
    const focus=document.activeElement;
    if(loadStatus==="available"&&(focus===document.body||focus===retryButton.current)){
      selectedContext.current?.focus({preventScroll:true});
    }
    const frame=requestAnimationFrame(()=>setRetrying(false));
    return ()=>cancelAnimationFrame(frame);
  },[loadStatus,retrying]);
  const opener=useRef<HTMLButtonElement|null>(null);
  const scope={tenant,session};
  const active=moveSource(source,scope,bookings,asOf);
  const canCheckMove=Boolean(active)&&loaded&&!busy&&loadedDaySlots.length>0;
  const compatible=(slot:Slot)=>Boolean(calendarMoveHint(source,scope,bookings,slot,selectedDate,asOf));
  const noVisibleReplacement=canCheckMove&&!daySlots.some(compatible);
  const hiddenByCapacity=noVisibleReplacement&&capacity!=="all"&&loadedDaySlots.some(compatible);
  const displayed=loaded?bookings.filter(row=>moveSource(row,scope,bookings,asOf)
    &&businessDay(row.slot.starts_at,timezone)===selectedDate):[];
  const currentProposalBooking=proposal&&loaded
    ?currentRecoveryBooking(proposal.hint,{...scope,bookings},Math.max(proposal.hint.receivedAt,asOf)):null;
  const currentTargets=proposal&&loaded?slots.filter(slot=>slot.id===proposal.hint.slotId):[];
  const reviewedTarget=currentTargets[0];
  // A later snapshot must not re-enable a review that has already been invalidated.
  // Keep the dialog mounted so the user can read the recovery message and close it.
  const invalidated=Boolean(proposal&&(proposal.invalidated||loadStatus==="unavailable"||
    proposal.hint.day!==selectedDate||(loaded&&(!currentProposalBooking||currentTargets.length!==1||
      !replacementMatchesRecovery(reviewedTarget,proposal.hint,currentProposalBooking,Math.max(proposal.hint.receivedAt,asOf))||
      reviewedTarget.professional_id!==proposal.target.professional_id||
      reviewedTarget.professional!==proposal.target.professional||reviewedTarget.branch_name!==proposal.target.branch_name))));
  if(proposal&&invalidated&&!proposal.invalidated)setProposal({...proposal,invalidated:true});

  function chooseSlot(slot:Slot,origin:MoveSource|null,now:number,trigger:HTMLButtonElement|null=null) {
    if(busy||!loaded||slots.filter(row=>row.id===slot.id).length!==1)return;
    const booking=moveSource(origin,scope,bookings,now);
    const hint=booking&&calendarMoveHint(origin,scope,bookings,slot,selectedDate,now);
    if(booking&&hint){opener.current=trigger;setProposal({hint,booking,target:slot,invalidated:false});setNotice("");}
    else setNotice("That interval can’t replace this booking. Select a fresh time for the same service.");
  }

  function selectDay(day:string){
    setRetrying(false);
    onDayChange(day);
  }
  function goToToday() {
    // An open workspace may cross midnight without reloading. Use the business clock
    // at activation, without moving the date the user is reviewing in the background.
    const today = localDate(new Date().toISOString(), timezone);
    setFirstDate(today);
    if (selectedDate !== today) selectDay(today);
    else if (offset !== 0) { setRetrying(false); onPageChange(0); }
  }
  function moveAdjacentDay(days: number) {
    const day = shiftCalendarDay(selectedDate, days);
    if (day < firstDate) setFirstDate(shiftCalendarDay(firstDate, -7));
    else if (day > dates[6]) setFirstDate(shiftCalendarDay(firstDate, 7));
    selectDay(day);
  }
  function moveWeek(days: number) {
    const next = shiftCalendarDay(firstDate, days);
    setFirstDate(next);
    selectDay(shiftCalendarDay(selectedDate, days));
  }

  return <section className={`sq-section ${styles.calendar}`} aria-labelledby="schedule-calendar-heading">
    <div className={styles.header}>
      <div>
        <p className="sq-kicker">Scheduling workspace</p>
        <h2 ref={heading} id="schedule-calendar-heading" tabIndex={-1}>Appointment calendar</h2>
      </div>
      <div className={styles.navigation}>
        <button type="button" className="sq-icon" aria-label="Previous week" onClick={() => moveWeek(-7)}>
          <ChevronLeft size={18}/>
        </button>
        <button type="button" className="sq-outline" onClick={goToToday}>
          Today
        </button>
        <button type="button" className="sq-icon" aria-label="Next week" onClick={() => moveWeek(7)}>
          <ChevronRight size={18}/>
        </button>
      </div>
    </div>
    <div className={styles.navigation} role="group" aria-label="Calendar view">
      <button type="button" className="sq-outline" aria-pressed={view==="week"} onClick={()=>setView("week")}>Week overview</button>
      <button type="button" className="sq-outline" aria-pressed={view==="day"} onClick={()=>setView("day")}>Day grid</button>
    </div>
    <p className={styles.note}>Only the selected date and loaded page are known. Other dates have not been checked.</p>
    {view==="week"?<div className={styles.days} role="group" aria-label="Choose business date">
      {dates.map(date => <button
        type="button"
        key={date}
        aria-label={label(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        aria-describedby={dateStatusId+"-"+date}
        aria-pressed={selectedDate === date}
        onClick={() => { if(date!==selectedDate){selectDay(date);} }}
      >
        <span>{label(date, { weekday: "short" })}</span>
        <strong>{label(date, { day: "numeric" })}</strong>
        <small id={dateStatusId+"-"+date}>{date!==selectedDate?"Not loaded":loaded?`${loadedDaySlots.length} loaded`:loadStatus==="unavailable"?"Unavailable":"Loading"}</small>
      </button>)}
    </div>:<div className={styles.navigation} role="group" aria-label="Choose adjacent business date">
      <button type="button" className="sq-outline" onClick={()=>moveAdjacentDay(-1)}>Previous day</button>
      <button type="button" className="sq-outline" onClick={()=>moveAdjacentDay(1)}>Next day</button>
    </div>}
    <div className={styles.header}>
      <p ref={selectedContext} tabIndex={-1} aria-live="polite">{label(selectedDate, { day: "numeric", month: "long", year: "numeric" })} · {timezone}</p>
      <label className={styles.filter}>Capacity
        <select value={capacity} onChange={event => setCapacity(event.target.value)}>
          <option value="all">All intervals</option>
          <option value="appointment">Appointments</option>
          <option value="walk_in">Walk-ins</option>
          <option value="recovery">Recovery</option>
        </select>
      </label>
    </div>
    {(displayed.length>0||active||source)&&<section className={styles.moves} aria-label="Calendar moves">
      <h3>Propose a calendar move</h3>
      <p>Drag a confirmed appointment onto a compatible time, or select it and choose a replacement. The customer must accept before anything moves.</p>
      {displayed.map(row=><div key={row.id} className={styles.moveSource}>
        <span className={styles.moveGrip} data-testid="calendar-move-grip" draggable={!busy}
        onDragStart={event=>{
          if(busy)return;
          const choice={id:row.id,version:row.version};
          drag.current=choice;setSource(choice);setNotice("");
          event.dataTransfer.setData("application/x-winterfell-calendar-move","preview");
          event.dataTransfer.setData("text/plain","WINTERFELL preview");
          event.dataTransfer.effectAllowed="copy";
        }}
        onDragEnd={()=>{drag.current=null;}}>Drag</span>
        <button type="button" className="sq-outline" disabled={busy} aria-pressed={active?.id===row.id}
          onClick={()=>{setSource({id:row.id,version:row.version});setNotice("");}}>
          Select {tokenLabel(row.token_number)} · {row.slot.service} · {formatTime(row.slot.starts_at,timezone)}
        </button>
      </div>)}
      {active&&<p role="status">Selected {tokenLabel(active.token_number)}. {hiddenByCapacity
        ?"The capacity filter hides a compatible replacement on this page."
        :noVisibleReplacement?"No compatible replacement on this loaded page. Check another date or interval page."
        :"Choose a replacement below or load another date."}</p>}
      {hiddenByCapacity&&<button type="button" className={`sq-outline ${styles.moveFilterAction}`} onClick={()=>{
        selectedContext.current?.focus();
        setCapacity("all");
      }}>Show all loaded intervals</button>}
      {source&&!active&&<p role="status">That booking changed or expired. Select it again if it is still eligible.</p>}
      {source&&<button type="button" className="sq-outline" onClick={()=>{setSource(null);setNotice("");}}>Clear move selection</button>}
    </section>}
    {notice&&<p ref={result} role="status" tabIndex={-1}>{notice}</p>}
    {!loaded ? <div key="loading" className={styles.loadState}>
      {loadStatus==="unavailable"?<p role="alert">Couldn’t load this date’s intervals.</p>:
        <p role="status">Loading intervals for the selected date.</p>}
      {(loadStatus==="unavailable"||retrying)&&<button type="button" ref={retryButton} className="sq-outline"
        aria-disabled={loadStatus==="loading"} onClick={()=>{
          if(loadStatus==="loading"||retrying)return;
          setRetrying(true);onRetry();
        }}>Retry selected date</button>}
    </div> : !daySlots.length
      ? <div key="empty" className={styles.empty}>
        <p role="status">{emptyMessage}</p>
        {loadedDaySlots.length>0?(!hiddenByCapacity&&<button type="button" className="sq-outline" onClick={()=>{
          setCapacity("all");
          selectedContext.current?.focus({preventScroll:true});
        }}>Show all intervals</button>):offset>0?
          <button type="button" className="sq-outline" onClick={()=>{
            selectedContext.current?.focus();
            setRetrying(false);
            onPageChange(Math.max(0,offset-100));
          }}>Back to previous page</button>:
          <button type="button" className="sq-outline" onClick={()=>{
            selectedContext.current?.focus();
            moveAdjacentDay(1);
          }}>Check next date</button>}
      </div>
      : <div className={styles.grid} role="list" aria-label="Loaded intervals">{daySlots.map(slot => {
        const hint=calendarMoveHint(source,scope,bookings,slot,selectedDate,asOf);
        return <article key={slot.id} role="listitem" className={styles.interval}
          data-move-target={Boolean(hint)&&!busy}
          onDragOver={event=>{
            if(!busy&&drag.current&&calendarMoveHint(drag.current,scope,bookings,slot,selectedDate,asOf)){
              event.preventDefault();event.dataTransfer.dropEffect="copy";
            }
          }}
          onDrop={event=>{
            if(!drag.current)return;
            event.preventDefault();
            const origin=drag.current;drag.current=null;chooseSlot(slot,origin,Date.now());
          }}>
        <div className={styles.time}>{timeBand(slot.starts_at,timezone)}</div>
        <div>
          <strong>{slot.professional} · {slot.service}</strong>
          {slot.branch_name && <p>{slot.branch_name}</p>}
          <p>{formatTime(slot.starts_at, timezone)} · {slot.duration_min} min + {slot.buffer_min} min buffer</p>
          <p className={styles.state} data-open={slot.available}>{intervalState(slot)}</p>
        </div>
        <div className={styles.intervalActions}>
          <button type="button" className="sq-outline" disabled={!slot.available || busy} onClick={() => onReserve(slot)}>
            {slot.available ? "Reserve at reception" : "Unavailable"}
          </button>
          {hint&&!busy&&<button type="button" className="sq-outline" onClick={event=>chooseSlot(slot,source,Date.now(),event.currentTarget)}>
            Review replacement
          </button>}
        </div>
      </article>;})}</div>}
    {proposal&&<ProposalDialog key={proposal.hint.bookingId+":"+proposal.hint.receivedAt}
      booking={proposal.booking} tenant={tenant.id} session={session} recovery={proposal.hint} calendarMove invalidated={invalidated}
      disabled={busy} onExpired={onExpired} onClose={()=>{
        const trigger=opener.current;opener.current=null;setProposal(null);
        requestAnimationFrame(()=>{
          if(!invalidated&&trigger?.isConnected&&!trigger.disabled)trigger.focus();
          else heading.current?.focus();
        });
      }} onSent={()=>{
        opener.current=null;
        const focused=document.activeElement;
        focusResult.current=focused===document.body||Boolean(focused?.closest('dialog, [role="dialog"]'));
        setProposal(null);setSource(null);setNotice("Proposal sent. The original booking stays confirmed until the customer accepts.");
      }}/>}
    <div className={styles.pager} role="group" aria-label="Interval pages">
      <button className="sq-outline" type="button" aria-disabled={!canPrevious} onClick={()=>{
        if(canPrevious){setRetrying(false);onPageChange(Math.max(0,offset-100));}
      }}>Previous intervals</button>
      <small role="status">Page {pageNumber} · Capacity filter applies to this page</small>
      <button className="sq-outline" type="button" aria-disabled={!canNext} onClick={()=>{
        if(canNext){setRetrying(false);onPageChange(offset+100);}
      }}>Next intervals</button>
    </div>
  </section>;
}
