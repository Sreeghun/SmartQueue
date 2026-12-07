"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Session, Slot, Tenant } from "../../lib/schedule-api";

export function WalkInIntake({session,tenant,disabled,onIssued,onExpired}: {
  session:Session; tenant:Tenant; disabled:boolean; onIssued:()=>void; onExpired:()=>void;
}) {
  const [open,setOpen]=useState(false);
  const [slots,setSlots]=useState<Slot[]|null>(null);
  const [selected,setSelected]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [working,setWorking]=useState(false);
  const [revision,setRevision]=useState(0);
  const submission=useRef<{id:string;key:string}|null>(null);
  const sending=useRef(false);

  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    request<Slot[]>(apiBase,"/schedule/reception-walk-ins/slots",{
      sessionRef:session.session_id,tenant:tenant.id,signal:controller.signal,
    }).then(data=>{
      if(!controller.signal.aborted)setSlots(data.filter(slot=>slot.available&&slot.allocation==="walk_in"));
    }).catch(e=>{
      if(controller.signal.aborted)return;
      setSlots([]);
      setError(e instanceof Error?e.message:"Could not load walk-in availability.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    });
    return()=>controller.abort();
  },[open,revision,session.session_id,tenant.id,onExpired]);

  function reload(){
    setSlots(null);setSelected("");setRevision(value=>value+1);
  }

  async function issue(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(disabled||sending.current||!slots?.some(slot=>slot.id===selected))return;
    if(!window.confirm("Issue a checked-in token for this walk-in?"))return;
    if(submission.current?.id!==selected)submission.current={id:selected,key:crypto.randomUUID()};
    sending.current=true;setWorking(true);setError("");setNotice("");
    try{
      const booking=await request<Booking>(apiBase,"/schedule/reception-walk-ins",{
        method:"POST",sessionRef:session.session_id,tenant:tenant.id,key:submission.current.key,body:{slot_id:selected},
      });
      setNotice(`Token ${tokenLabel(booking.token_number)}. Reserved start: ${formatTime(booking.slot.starts_at,booking.slot.timezone)}.`);
      submission.current=null;
      reload();onIssued();
    }catch(e){
      setError(e instanceof Error?e.message:"Could not confirm the walk-in. Retry to check the same request.");
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        else if(e.status===403||e.status===404||e.status===409)reload();
      }
    }finally{
      sending.current=false;setWorking(false);
    }
  }

  return <details className="sq-panel" onToggle={e=>{const next=e.currentTarget.open;setOpen(next);if(!next)setSlots(null);}}>
    <summary>Check in a walk-in</summary>
    <form className="sq-form" onSubmit={issue}>
      <p>Use reserved walk-in capacity for this business today. Appointment capacity is protected.</p>
      {notice&&<p className="sq-positive" role="status">{notice}</p>}
      {error&&<p className="sq-error" role="alert">{error}</p>}
      {open&&slots===null&&<p role="status">Loading reserved walk-in times.</p>}
      {slots?.length===0&&!error&&<p>No walk-in times are available today. Manage reserves in the scheduling studio.</p>}
      <label>Reserved walk-in time
        <select required value={selected} disabled={disabled||working||!slots?.length} onChange={e=>setSelected(e.target.value)}>
          <option value="">Choose a time</option>
          {slots?.map(slot=><option key={slot.id} value={slot.id}>
            {formatTime(slot.starts_at,slot.timezone)} / {slot.service} / {slot.professional}
          </option>)}
        </select>
      </label>
      <div className="sq-actions">
        <button className="sq-primary" disabled={disabled||working||!slots?.some(slot=>slot.id===selected)}>
          {working?"Issuing token.":"Issue walk-in token"}
        </button>
        <button type="button" className="sq-outline" disabled={working} onClick={()=>{setError("");reload();}}>Refresh walk-in times</button>
      </div>
    </form>
  </details>;
}
