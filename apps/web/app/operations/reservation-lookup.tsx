import {useId, useState} from "react";
import type {ReactNode} from "react";
import type {Booking} from "../../lib/schedule-api";

function positiveReference(value:string):number|null{
  const match=/^(?:WF-)?([0-9]{1,10})$/i.exec(value.trim());
  if(!match)return null;
  const reference=Number(match[1]);
  return reference>0?reference:null;
}

export function ReservationLookup({bookings,renderBooking}:{bookings:Booking[];renderBooking:(row:Booking)=>ReactNode}){
  const help=useId();
  const [draft,setDraft]=useState("");
  const [reference,setReference]=useState<number|null>(null);
  const [invalid,setInvalid]=useState(false);
  const visible=reference===null?bookings:bookings.filter(booking=>booking.token_number===reference);
  return <>
    <form className="sq-form" onSubmit={event=>{
      event.preventDefault();
      const next=positiveReference(draft);
      setInvalid(next===null);
      if(next!==null)setReference(next);
    }}>
      <label>Booking reference
        <input type="search" value={draft} maxLength={15} placeholder="WF-0001"
          aria-describedby={help} aria-invalid={invalid} onChange={event=>{setDraft(event.target.value);setInvalid(false);}}/>
      </label>
      <small id={help}>Find a reference in the reservations currently loaded for this business.</small>
      <div className="sq-actions">
        <button className="sq-outline" type="submit">Find booking</button>
        {reference!==null&&<button className="sq-outline" type="button" onClick={()=>{
          setDraft("");setReference(null);setInvalid(false);
        }}>Clear lookup</button>}
      </div>
      {invalid&&<p role="alert" className="sq-error">Enter a booking reference such as WF-0001 or 1.</p>}
    </form>
    {reference!==null&&<p role="status">{visible.length
      ?`${visible.length} matching ${visible.length===1?"booking":"bookings"}.`
      :"No matching reference in the loaded reservations."}</p>}
    {reference===null&&!bookings.length&&<p>No appointments recorded.</p>}
    <div className="sq-list">{visible.map(renderBooking)}</div>
  </>;
}
