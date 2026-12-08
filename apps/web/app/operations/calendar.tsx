"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { formatTime, localDate } from "../../lib/schedule-api";
import type { Slot } from "../../lib/schedule-api";
import styles from "./calendar.module.css";
import {calendarIntervals, intervalState, shiftCalendarDay, timeBand} from "./calendar-grid-model";

function label(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
}

export function OperationsCalendar({ slots, selectedDate, timezone, busy, loaded, offset, onDayChange, onPageChange, onReserve }: {
  slots: Slot[];
  selectedDate: string;
  timezone: string;
  busy: boolean;
  loaded: boolean;
  offset: number;
  onDayChange: (day: string) => void;
  onPageChange: (offset: number) => void;
  onReserve: (slot: Slot) => void;
}) {
  const [today] = useState(() => localDate(new Date().toISOString(), timezone));
  const [firstDate, setFirstDate] = useState(selectedDate || today);
  const [capacity, setCapacity] = useState("all");
  const [view,setView]=useState<"week"|"day">("week");
  const dates = Array.from({ length: 7 }, (_, index) => shiftCalendarDay(firstDate, index));
  const daySlots = loaded?calendarIntervals(slots,selectedDate,timezone,capacity):[];

  function moveWeek(days: number) {
    const next = shiftCalendarDay(firstDate, days);
    setFirstDate(next);
    onDayChange(next);
  }

  return <section className={`sq-section ${styles.calendar}`} aria-labelledby="schedule-calendar-heading">
    <div className={styles.header}>
      <div>
        <p className="sq-kicker">Scheduling workspace</p>
        <h2 id="schedule-calendar-heading">Appointment calendar</h2>
      </div>
      <div className={styles.navigation}>
        <button type="button" className="sq-icon" aria-label="Previous week" onClick={() => moveWeek(-7)}>
          <ChevronLeft size={18}/>
        </button>
        <button type="button" className="sq-outline" onClick={() => { setFirstDate(today); if(selectedDate!==today){onDayChange(today);}else if(offset!==0){onPageChange(0);} }}>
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
    {view==="week"?<div className={styles.days} aria-label="Choose business date">
      {dates.map(date => <button
        type="button"
        key={date}
        aria-label={label(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        aria-pressed={selectedDate === date}
        onClick={() => { if(date!==selectedDate){onDayChange(date);} }}
      >
        <span>{label(date, { weekday: "short" })}</span>
        <strong>{label(date, { day: "numeric" })}</strong>
        <small>{date===selectedDate&&loaded?`${daySlots.length} loaded`:"Not loaded"}</small>
      </button>)}
    </div>:<div className={styles.navigation} aria-label="Choose adjacent business date">
      <button type="button" className="sq-outline" onClick={()=>{const day=shiftCalendarDay(selectedDate,-1);setFirstDate(day);onDayChange(day);}}>Previous day</button>
      <button type="button" className="sq-outline" onClick={()=>{const day=shiftCalendarDay(selectedDate,1);setFirstDate(day);onDayChange(day);}}>Next day</button>
    </div>}
    <div className={styles.header}>
      <p aria-live="polite">{label(selectedDate, { day: "numeric", month: "long", year: "numeric" })} · {timezone}</p>
      <label className={styles.filter}>Capacity
        <select value={capacity} onChange={event => setCapacity(event.target.value)}>
          <option value="all">All intervals</option>
          <option value="appointment">Appointments</option>
          <option value="walk_in">Walk-ins</option>
          <option value="recovery">Recovery</option>
        </select>
      </label>
    </div>
    {!loaded ? <p role="status" className={styles.empty}>Loading selected date or availability unavailable. Use Refresh if needed.</p> : !daySlots.length
      ? <p className={styles.empty}>No loaded intervals for this date and capacity filter.</p>
      : <div className={styles.grid} role="list" aria-label="Loaded intervals">{daySlots.map(slot => <article key={slot.id} role="listitem" className={styles.interval}>
        <div className={styles.time}>{timeBand(slot.starts_at,timezone)}</div>
        <div>
          <strong>{slot.professional} · {slot.service}</strong>
          {slot.branch_name && <p>{slot.branch_name}</p>}
          <p>{formatTime(slot.starts_at, timezone)} · {slot.duration_min} min + {slot.buffer_min} min buffer</p>
          <p className={styles.state} data-open={slot.available}>{intervalState(slot)}</p>
        </div>
        <button type="button" className="sq-outline" disabled={!slot.available || busy} onClick={() => onReserve(slot)}>
          {slot.available ? "Reserve at reception" : "Unavailable"}
        </button>
      </article>)}</div>}
    <div className={styles.pager}><button className="sq-outline" type="button" disabled={!loaded||offset===0} onClick={()=>onPageChange(Math.max(0,offset-100))}>Previous intervals</button><small>Page {Math.floor(offset/100)+1} · capacity filter applies to this page</small><button className="sq-outline" type="button" disabled={!loaded||slots.length<100||offset>=5000} onClick={()=>onPageChange(offset+100)}>Next intervals</button></div>
  </section>;
}
