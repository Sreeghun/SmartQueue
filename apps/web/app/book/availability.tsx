"use client";
import { useState } from "react";
import { CalendarDays, Check, Clock3 } from "lucide-react";
import { choices, localDate, professionalKey, serviceKey } from "../../lib/schedule-api";
import type { Slot } from "../../lib/schedule-api";

export function Availability({slots,selected,onSelect,disabled}:{slots:Slot[];selected:Slot|null;onSelect:(s:Slot|null)=>void;disabled:boolean}){
  const [service,setService]=useState("");
  const [professional,setProfessional]=useState("");
  const [day,setDay]=useState("");
  const services=[...new Map(slots.map(s=>[serviceKey(s),s])).entries()];
  const eligible=choices(slots,service,"","");
  const professionals=[...new Map(eligible.map(s=>[professionalKey(s),s])).entries()];
  const times=choices(eligible,"",professional,"");
  const days=[...new Set(times.map(s=>localDate(s.starts_at,s.timezone)))].sort();
  const chosenDay=days.includes(day)?day:days[0]??"";
  const visible=choices(times,"","",chosenDay);
  return <div className="wf-availability">
    <div className="wf-step"><span>01</span><div><h3>Choose your service</h3><small>Pick what suits your visit</small></div></div>
    <div className="wf-options">{services.map(([id,s])=><button type="button" key={id} className="wf-option" aria-pressed={service===id} disabled={disabled} onClick={()=>{setService(id);setProfessional("");setDay("");onSelect(null);}}><strong>{s.service}</strong><small>{s.duration_min} min</small></button>)}</div>
    <div className="wf-step"><span>02</span><div><h3>Your professional</h3><small>Choose a specialist or see everyone</small></div></div>
    <div className="wf-options"><button type="button" className="wf-option" aria-pressed={!professional} disabled={disabled} onClick={()=>{setProfessional("");setDay("");onSelect(null);}}>Any available</button>{professionals.map(([id,s])=><button type="button" key={id} className="wf-option" aria-pressed={professional===id} disabled={disabled} onClick={()=>{setProfessional(id);setDay("");onSelect(null);}}><strong>{s.professional}</strong><small>{s.specialty}</small></button>)}</div>
    <div className="wf-step"><span>03</span><div><h3>Find your time</h3><small>{slots[0]?.timezone??"Business timezone"}</small></div></div>
    <div className="wf-days">{days.map(d=><button type="button" key={d} aria-pressed={chosenDay===d} disabled={disabled} className="wf-day" onClick={()=>{setDay(d);onSelect(null);}}><small>{new Date(d+'T12:00:00Z').toLocaleDateString('en-IN',{weekday:'short',timeZone:'UTC'})}</small><strong>{d.slice(8)}</strong><small>{new Date(d+'T12:00:00Z').toLocaleDateString('en-IN',{month:'short',timeZone:'UTC'})}</small></button>)}</div>
    <div className="wf-time-grid">{visible.map(s=><button type="button" className="wf-option" key={s.id} disabled={disabled} aria-pressed={selected?.id===s.id} onClick={()=>onSelect(s)}><strong><Clock3 size={14}/>{new Date(s.starts_at).toLocaleTimeString('en-IN',{timeZone:s.timezone,hour:'numeric',minute:'2-digit'})}{selected?.id===s.id&&<Check size={14}/>}</strong><small>{s.professional} · {s.service}</small></button>)}</div>
    {!visible.length&&<p className="sq-empty"><CalendarDays size={24}/> No available time in this selection. Refresh or choose another professional.</p>}
  </div>;
}
