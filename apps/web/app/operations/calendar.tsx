"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { formatTime, localDate } from "../../lib/schedule-api";
import type { Slot } from "../../lib/schedule-api";
import styles from "./calendar.module.css";

function shift(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function label(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
}

export function OperationsCalendar({ slots, timezone, busy, loaded, offset, onDayChange, onPageChange, onReserve }: {
  slots: Slot[];
  timezone: string;
  busy: boolean;
  loaded: boolean;
  offset: number;
  onDayChange: (day: string) => void;
  onPageChange: (offset: number) => void;
  onReserve: (slot: Slot) => void;
}) {
  const [today] = useState(() => localDate(new Date().toISOString(), timezone));
  const [firstDate, setFirstDate] = useState(today);
  const [selectedDate, setSelectedDate] = useState(today);
  const [capacity, setCapacity] = useState("all");
  const dates = Array.from({ length: 7 }, (_, index) => shift(firstDate, index));
  const byDate = new Map<string, Slot[]>();
  for (const slot of slots) {
    if (capacity !== "all" && slot.allocation !== capacity) continue;
    const date = localDate(slot.starts_at, timezone);
    const group = byDate.get(date) ?? [];
    group.push(slot);
    byDate.set(date, group);
  }
  const daySlots = byDate.get(selectedDate) ?? [];

  function moveWeek(days: number) {
    const next = shift(firstDate, days);
    setFirstDate(next);
    setSelectedDate(next);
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
        <button type="button" className="sq-outline" onClick={() => { setFirstDate(today); if(selectedDate!==today){setSelectedDate(today);onDayChange(today);}else if(offset!==0){onPageChange(0);} }}>
          Today
        </button>
        <button type="button" className="sq-icon" aria-label="Next week" onClick={() => moveWeek(7)}>
          <ChevronRight size={18}/>
        </button>
      </div>
    </div>
    <div className={styles.days} aria-label="Choose business date">
      {dates.map(date => <button
        type="button"
        key={date}
        aria-label={label(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        aria-pressed={selectedDate === date}
        onClick={() => { if(date!==selectedDate){setSelectedDate(date);onDayChange(date);} }}
      >
        <span>{label(date, { weekday: "short" })}</span>
        <strong>{label(date, { day: "numeric" })}</strong>
        <small>{date===selectedDate&&loaded?`${byDate.get(date)?.length ?? 0} loaded`:"—"}</small>
      </button>)}
    </div>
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
      : <div className="sq-list">{daySlots.map(slot => <article key={slot.id}>
        <div>
          <strong>{slot.professional} · {slot.service}</strong>
          {slot.branch_name && <p>{slot.branch_name}</p>}
          <p>{formatTime(slot.starts_at, timezone)} · {slot.duration_min} min + {slot.buffer_min} min buffer</p>
          <p>{slot.allocation.replaceAll("_", " ")} · {slot.published ? "Published" : "Internal"}</p>
        </div>
        <button type="button" className="sq-outline" disabled={!slot.available || busy} onClick={() => onReserve(slot)}>
          {slot.available ? "Reserve at reception" : "Unavailable"}
        </button>
      </article>)}</div>}
    <div className={styles.pager}><button className="sq-outline" type="button" disabled={!loaded||offset===0} onClick={()=>onPageChange(Math.max(0,offset-100))}>Previous intervals</button><small>Page {Math.floor(offset/100)+1} · capacity filter applies to this page</small><button className="sq-outline" type="button" disabled={!loaded||slots.length<100||offset>=5000} onClick={()=>onPageChange(offset+100)}>Next intervals</button></div>
  </section>;
}
