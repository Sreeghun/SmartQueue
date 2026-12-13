"use client";
import Image from "next/image";
import { ChevronLeft, ChevronRight, CalendarDays, ImageOff } from "lucide-react";
import { useState, type Ref } from "react";
import artStyles from "./business-art.module.css";
import { categoryScene, monthCells, monthShift } from "../../../../packages/premium-ui/index";
import care from "../../../mobile/assets/wf-care-illustration.jpg";
import salon from "../../../mobile/assets/wf-salon-illustration.jpg";
import spa from "../../../mobile/assets/wf-spa-illustration.jpg";
import lab from "../../../mobile/assets/wf-lab-illustration.jpg";
import general from "../../../mobile/assets/wf-general-illustration.jpg";
const scenes={care,salon,spa,lab,general};
export function BusinessArt({category}:{category:string}) {
  const scene=categoryScene(category);
  return <BusinessScene key={scene} scene={scene} category={category}/>;
}

function BusinessScene({scene,category}:{scene:keyof typeof scenes;category:string}){
  const [failed,setFailed]=useState(false);
  return <div className="wf-editorial-art">
    {failed?<div className={artStyles.unavailable}>
      <ImageOff size={24} aria-hidden="true"/>
      <span>Illustration unavailable</span>
    </div>:<>
      <Image src={scenes[scene]} alt="" width={720} height={432} unoptimized onError={()=>setFailed(true)}/>
      <span>Illustration · {category}</span>
    </>}
  </div>;
}
const visitDateFormatter=new Intl.DateTimeFormat("en-IN",{dateStyle:"full",timeZone:"UTC"});
export function visitDateLabel(day:string){return visitDateFormatter.format(new Date(`${day}T12:00:00Z`));}

export function VisitCalendar({day,days,onChange,disabled,headingRef}:{day:string;days:string[];onChange:(day:string)=>void;disabled:boolean;headingRef?:Ref<HTMLHeadingElement>}) {
  // Navigation is independent of the selected appointment date; no date is silently chosen.
  const [view,setView]=useState<string|null>(null);
  const selectedMonth=day.slice(0,7);
  const month=view??selectedMonth;
  const min=days[0];const max=days.at(-1);
  const prev=monthShift(month,-1);const next=monthShift(month,1);
  const canGoBack=!!min&&prev>=min.slice(0,7);
  const canGoForward=!!max&&next<=max.slice(0,7);
  const allowed=(d:string)=>!!min&&!!max&&d>=min&&d<=max;
  const select=(d:string)=>{if(!disabled&&allowed(d)){setView(d.slice(0,7));onChange(d);}};
  const title=new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(`${month}-01T12:00:00Z`));
  return <div className="wf-date-panel wf-month-panel"><div className="wf-step"><span><CalendarDays size={18}/></span><div><h3 ref={headingRef} tabIndex={-1}>Choose a visit date</h3><small>Availability is checked after selection.</small></div></div><div className="wf-month-toolbar"><strong aria-live="polite">{title}</strong><div>{/* Keep the focused month arrow in the keyboard order at a date limit. */}
      <button type="button" className="sq-icon" aria-label="Previous month" disabled={disabled} aria-disabled={!canGoBack}
        onClick={()=>{if(!disabled&&canGoBack)setView(prev);}}><ChevronLeft size={17}/></button>
      <button type="button" className="sq-icon" aria-label="Next month" disabled={disabled} aria-disabled={!canGoForward}
        onClick={()=>{if(!disabled&&canGoForward)setView(next);}}><ChevronRight size={17}/></button></div></div><div className="wf-month-grid" aria-label="Calendar dates">{["M","T","W","T","F","S","S"].map((d,i)=><small key={`weekday-${i}`}>{d}</small>)}{monthCells(month).map((d,i)=>d?<button type="button" key={d} className="wf-month-day" aria-label={visitDateLabel(d)} aria-pressed={d===day} disabled={disabled||!allowed(d)} onClick={()=>select(d)}>{Number(d.slice(8))}</button>:<span key={`blank-${i}`}/>)}</div><label className="wf-date-jump">Jump to date<input type="date" value={day} min={min} max={max} disabled={disabled} onChange={e=>select(e.target.value)}/></label><small className="wf-calendar-note">{month===selectedMonth?"Choose a date to check for published times.":"Choose a date in this month to update the times shown below."}</small></div>;
}
