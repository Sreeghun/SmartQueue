import type { ReactNode } from "react";
import type { Booking } from "../../lib/schedule-api";
import { appointmentSections } from "../../../../packages/schedule-client/appointment-history";

export function BookingHistory({bookings,asOf,failure,refreshing,renderBooking}:{
  bookings:Booking[];
  asOf:number;
  failure:string|null;
  refreshing:boolean;
  renderBooking:(booking:Booking,readOnly:boolean)=>ReactNode;
}){
  const [attention,upcoming,past]=appointmentSections(bookings,asOf);
  if(!asOf&&!failure)return <p role="status">Loading your appointments…</p>;
  return <div className="sq-form">
    {refreshing&&<p role="status">Refreshing your appointments…</p>}
    {failure&&!refreshing?<p className="sq-error" role="alert">
      {bookings.length
        ?<>{failure==="Appointment history could not be read."?failure:"Could not refresh appointments."} Refresh before making changes.</>
        :<>Could not load your appointments. Use Refresh to try again.</>}
    </p>:!refreshing&&!bookings.length?<p>No appointments booked yet.</p>
      :!failure&&!refreshing&&!attention.items.length&&!upcoming.items.length?<p>No active or upcoming appointments.</p>:null}
    {[attention,upcoming].filter(section=>section.items.length>0).map(section=><section key={section.key}
      aria-labelledby={`booking-history-${section.key}`}>
      <h3 id={`booking-history-${section.key}`}>{section.title} ({section.items.length})</h3>
      <div className="sq-results">{section.items.map(booking=>renderBooking(booking,failure!==null))}</div>
    </section>)}
    {past.items.length>0&&<details className="sq-panel">
      <summary>Past appointments ({past.items.length})</summary>
      <div className="sq-results">{past.items.map(booking=>renderBooking(booking,failure!==null))}</div>
    </details>}
  </div>;
}
