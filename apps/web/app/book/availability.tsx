"use client";
import { useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CalendarDays, Check, Clock3, Users } from "lucide-react";
import { availableLocations, slotsAtLocation, choices, professionalKey, serviceKey, formatTime } from "../../lib/schedule-api";
import { initials } from "../../../../packages/premium-ui/index";
import type { Slot } from "../../lib/schedule-api";
import { appointmentTimeOffset } from "./appointment-time-offset";
import { listedPrice } from "../../lib/service-price";
import { fitsEstimatedFinish } from "../../../../packages/schedule-client/finish-filter";

function AvailabilityTime({children, disabled, selected, onSelect, onFocusLost}:{
  children:ReactNode;disabled:boolean;selected:boolean;onSelect:()=>void;onFocusLost:()=>void;
}){
  const attach=useCallback((button:HTMLButtonElement|null)=>{
    if(!button)return;
    return ()=>{
      // Polling may remove this exact time. Don't move focus if the customer
      // has already moved elsewhere, and never choose a replacement for them.
      if(button.ownerDocument.activeElement===button)onFocusLost();
    };
  },[onFocusLost]);
  return <button ref={attach} type="button" className="wf-option" disabled={disabled}
    aria-pressed={selected} onClick={onSelect}>{children}</button>;
}

export function Availability({slots,selected,onSelect,disabled,profileContext=false,finishCutoff,hideChoices=false}:{slots:Slot[];selected:Slot|null;onSelect:(s:Slot|null)=>void;disabled:boolean;profileContext?:boolean;finishCutoff?:number|null;hideChoices?:boolean}){
  const [service,setService]=useState("");
  const [professional,setProfessional]=useState("");
  const [location,setLocation]=useState("");
  const serviceHeading=useRef<HTMLHeadingElement>(null);
  const timeHeading=useRef<HTMLHeadingElement>(null);
  const focusTimeHeading=useCallback(()=>timeHeading.current?.focus(),[]);
  // Keep explicit preferences when a successful polling snapshot briefly has no times.
  if(hideChoices)return null;
  const locations=availableLocations(slots);
  const localSlots=slotsAtLocation(slots,location);
  const services=[...new Map(localSlots.map(s=>[serviceKey(s),s])).entries()];
  const eligible=choices(localSlots,service,"","");
  const professionals=[...new Map(eligible.map(s=>[professionalKey(s),s])).entries()];
  const selectionNoLongerListed=Boolean((location&&!locations.some(item=>item.value===location))||
    (service&&!services.some(([id])=>id===service))||
    (professional&&!professionals.some(([id])=>id===professional)));
  const times=choices(eligible,"",professional,"");
  function clearPreferences(){
    setLocation("");setService("");setProfessional("");onSelect(null);
    serviceHeading.current?.focus();
  }
  function chooseLocation(value:string){
    if(value===location)return;
    setLocation(value);setService("");setProfessional("");onSelect(null);
  }
  function chooseService(value:string){
    if(value===service)return;
    setService(value);setProfessional("");onSelect(null);
  }
  function chooseProfessional(value:string){
    if(value===professional)return;
    setProfessional(value);onSelect(null);
  }
  function clearService(){
    if(!service)return;
    setService("");
    if(professional&&!localSlots.some(slot=>professionalKey(slot)===professional))setProfessional("");
    onSelect(null);
  }
  const visible=finishCutoff===undefined?times:times.filter(s=>finishCutoff!==null&&fitsEstimatedFinish(s,finishCutoff));
  return <div className="wf-availability">
    {selectionNoLongerListed&&<div className="sq-form" style={{
      maxInlineSize:"min(100%, calc(100vw - 110px))",minInlineSize:0,overflowWrap:"anywhere",
    }}>
      <p role="status">Your previous selection is no longer listed. Clear filters to see times for this date.</p>
      <button type="button" className="sq-outline" style={{minHeight:44,justifySelf:"start",maxInlineSize:"min(calc(100% - 16px), 210px)",minInlineSize:0,marginInline:8}} disabled={disabled}
        onClick={clearPreferences}>Clear filters</button>
    </div>}
    {(locations.length>1||location)&&<div className="wf-options" role="group" aria-label="Appointment location">
      <button type="button" className="wf-option" aria-pressed={!location} disabled={disabled} onClick={()=>chooseLocation("")}>All locations</button>
      {locations.map(option=><button key={option.value} type="button" className="wf-option" aria-pressed={location===option.value} disabled={disabled} onClick={()=>chooseLocation(option.value)}>{option.label}</button>)}
    </div>}
    <div className="wf-step"><span>01</span><div><h3 ref={serviceHeading} tabIndex={-1}>Choose your service</h3><small>Pick what suits your visit</small></div></div>
    <div className="wf-options" role="group" aria-label="Appointment service">{services.length>0&&<button type="button" className="wf-option" aria-pressed={!service} disabled={disabled} onClick={clearService}>{profileContext?"All matching services":"All services"}</button>}{services.map(([id,s])=><button type="button" key={id} className="wf-option" aria-pressed={service===id} disabled={disabled} onClick={()=>chooseService(id)}><strong>{s.service}</strong><small>{s.duration_min} min</small>{s.price_currency==="INR"&&listedPrice(s.price_minor)&&<small>Listed price {listedPrice(s.price_minor)}</small>}</button>)}</div>
    <div className="wf-step"><span>02</span><div><h3>Your professional</h3><small>Choose a specialist or see everyone</small></div></div>
    <div className="wf-options wf-professionals"><button type="button" className="wf-option" aria-pressed={!professional} disabled={disabled} onClick={()=>chooseProfessional("")}><span className="wf-avatar"><Users size={20}/></span><strong>{profileContext?"Any matching":"Any available"}</strong><small>All matching specialists</small></button>{professionals.map(([id,s])=><button type="button" key={id} className="wf-option" aria-pressed={professional===id} disabled={disabled} onClick={()=>chooseProfessional(id)}><span className="wf-avatar" aria-hidden="true">{initials(s.professional)}</span><strong>{s.professional}</strong><small>{s.specialty}</small></button>)}</div>
    <div className="wf-step"><span>03</span><div><h3 ref={timeHeading} data-time-choices-heading tabIndex={-1}>Choose an available time</h3><small>{slots[0]?.timezone??"Business timezone"}</small></div></div>
    <div className="wf-time-grid">{visible.map(s=><AvailabilityTime key={s.id} disabled={disabled} selected={selected?.id===s.id} onSelect={()=>onSelect(s)} onFocusLost={focusTimeHeading}><strong><Clock3 size={14}/>{new Date(s.starts_at).toLocaleTimeString('en-IN',{timeZone:s.timezone,hour:'numeric',minute:'2-digit'})}{selected?.id===s.id&&<Check size={14}/>}</strong><small>{appointmentTimeOffset(s.starts_at,s.timezone)}</small><small>{s.professional} · {s.service}</small>{s.branch_name&&<small>{s.branch_name}</small>}{finishCutoff!==undefined&&<small>Estimated finish by {formatTime(s.upper_finish,s.timezone)}</small>}</AvailabilityTime>)}</div>
    {!visible.length&&<p className="sq-empty"><CalendarDays size={24}/> No available time in this selection. Refresh or change the location, service, or professional.</p>}
  </div>;
}
