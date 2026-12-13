"use client";

import {useCallback,useRef,useState} from "react";
import type { ReactNode } from "react";
import type { Booking } from "../../lib/schedule-api";
import { appointmentSections } from "../../../../packages/schedule-client/appointment-history";

const pastBatch=5;

export function BookingHistory({bookings,asOf,failure,refreshing,onBrowseAppointments,renderBooking}:{
  bookings:Booking[];
  asOf:number;
  failure:string|null;
  refreshing:boolean;
  onBrowseAppointments:()=>void;
  renderBooking:(booking:Booking,readOnly:boolean)=>ReactNode;
}){
  const [limit,setLimit]=useState(pastBatch);
  const pastSummary=useRef<HTMLElement>(null);
  const recoverPagingFocus=useCallback((button:HTMLButtonElement|null)=>{
    if(!button)return;
    return ()=>{
      // Fresh history can make a paging control disappear while it has focus.
      if(document.activeElement===button)pastSummary.current?.focus();
    };
  },[]);
  const [attention,upcoming,past]=appointmentSections(bookings,asOf);
  if(!asOf&&!failure)return <p role="status">Loading your appointments…</p>;
  const noActive=!failure&&!refreshing&&!attention.items.length&&!upcoming.items.length;
  return <div className="sq-form">
    {refreshing&&<p role="status">Refreshing your appointments…</p>}
    {failure&&!refreshing?<p className="sq-error" role="alert">
      {bookings.length
        ?<>{failure==="Appointment history could not be read."?failure:"Could not refresh appointments."} Refresh before making changes.</>
        :<>Could not load your appointments. Use Refresh to try again.</>}
    </p>:noActive&&<>
      <p>{bookings.length?"No active or upcoming appointments.":"No appointments booked yet."}</p>
      <div className="sq-actions"><button type="button" className="sq-outline" style={{minHeight:44}}
        onClick={onBrowseAppointments}>Browse appointments</button></div>
    </>}
    {[attention,upcoming].filter(section=>section.items.length>0).map(section=><section key={section.key}
      aria-labelledby={`booking-history-${section.key}`}>
      <h3 id={`booking-history-${section.key}`}>{section.title} ({section.items.length})</h3>
      <div className="sq-results">{section.items.map(booking=>renderBooking(booking,failure!==null))}</div>
    </section>)}
    {past.items.length>0&&<details className="sq-panel" onToggle={event=>{if(!event.currentTarget.open)setLimit(pastBatch);}}>
      <summary ref={pastSummary} onClick={event=>{
        // Reset on native close activation before a rapid reopen can coalesce toggle events.
        if(event.currentTarget.parentElement?.hasAttribute("open"))setLimit(pastBatch);
      }}>Past appointments ({past.items.length})</summary>
      {past.items.length>pastBatch&&<div className="sq-form">
        <p role="status">Showing {Math.min(limit,past.items.length)} of {past.items.length} past appointments, newest first.</p>
        <div className="sq-actions">
          {limit<past.items.length&&<button ref={recoverPagingFocus} type="button" className="sq-outline" onClick={()=>{
            if(limit+pastBatch>=past.items.length)pastSummary.current?.focus();
            setLimit(limit+pastBatch);
          }}>Show older appointments</button>}
          {limit>pastBatch&&<button ref={recoverPagingFocus} type="button" className="sq-outline" onClick={()=>{
            pastSummary.current?.focus();
            setLimit(pastBatch);
          }}>Show newest five only</button>}
        </div>
      </div>}
      <div className="sq-results">{past.items.slice(0,limit).map(booking=>renderBooking(booking,failure!==null))}</div>
    </details>}
  </div>;
}
