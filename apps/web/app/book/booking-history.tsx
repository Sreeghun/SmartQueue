import type { ReactNode } from "react";
import type { Booking } from "../../lib/schedule-api";
import { appointmentSections } from "../../../../packages/schedule-client/appointment-history";

export function BookingHistory({bookings,asOf,failure,renderBooking}:{
  bookings:Booking[];
  asOf:number;
  failure:string|null;
  renderBooking:(booking:Booking)=>ReactNode;
}){
  const [attention,upcoming,past]=appointmentSections(bookings,asOf);
  if(!asOf&&!failure)return <p role="status">Loading your appointments…</p>;
  return <div className="sq-form">
    {failure?<p className="sq-error" role="alert">
      {bookings.length?"Could not refresh appointments. Showing the last loaded results.":"Could not load your appointments."}{" "}
      Use Refresh to try again. {failure}
    </p>:!bookings.length?<p>No appointments booked yet.</p>
      :!attention.items.length&&!upcoming.items.length?<p>No active or upcoming appointments.</p>:null}
    {[attention,upcoming].filter(section=>section.items.length>0).map(section=><section key={section.key}
      aria-labelledby={`booking-history-${section.key}`}>
      <h3 id={`booking-history-${section.key}`}>{section.title} ({section.items.length})</h3>
      <div className="sq-results">{section.items.map(renderBooking)}</div>
    </section>)}
    {past.items.length>0&&<details className="sq-panel">
      <summary>Past appointments ({past.items.length})</summary>
      <div className="sq-results">{past.items.map(renderBooking)}</div>
    </details>}
  </div>;
}
