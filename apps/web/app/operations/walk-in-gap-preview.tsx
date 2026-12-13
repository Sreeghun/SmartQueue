"use client";

import {useEffect,useRef,useState} from "react";
import type {MouseEvent} from "react";
import {apiBase,ApiFailure,deviceDateTime,formatTime,request} from "../../lib/schedule-api";
import styles from "./walk-in-gap-preview.module.css";

type Gap={state:"candidate"|"no_fit"|"active_service"|"unavailable";starts_at:string|null;ends_at:string|null};
type Review={signature:string;gap:Gap};
const message={
  no_fit:"No gap is long enough in this working window.",
  active_service:"The selected professional or resource has ongoing work. Confirm its status first.",
  unavailable:"This window could not be checked. Try a smaller window.",
};

export function WalkInGapPreview({service,tenant,sessionRef,timezone,disabled,canReserve,onExpired,onReserved}:{
  service:string;tenant:string;sessionRef:string;timezone:string;disabled:boolean;canReserve:boolean;
  onExpired:()=>void;onReserved:()=>void;
}){
  const [review,setReview]=useState<Review|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [loading,setLoading]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{const controller=active.current;active.current=null;controller?.abort();},[]);
  function payload(form:HTMLFormElement){
    const data=new FormData(form);
    const start=new Date(String(data.get("gap_window_start")));
    const end=new Date(String(data.get("gap_window_end")));
    const professional=data.get("professional");
    const buffer=data.get("buffer");
    if(typeof professional!=="string"||!professional||!Number.isFinite(start.getTime())||
      !Number.isFinite(end.getTime())||start>=end||buffer===null||buffer==="")return null;
    return {service_id:service,professional_id:professional,branch_id:data.get("branch_id")||null,
      resource_id:data.get("resource_id")||null,buffer_min:Number(buffer),window_start:start.toISOString(),
      window_end:end.toISOString()};
  }
  async function preview(event:MouseEvent<HTMLButtonElement>){
    const form=event.currentTarget.form;
    if(!form||active.current||disabled)return;
    const body=payload(form);
    setReview(null);setError("");setNotice("");
    if(!body){setError("Choose a professional and enter the working window first.");return;}
    const controller=new AbortController();
    const signature=JSON.stringify(body);
    active.current=controller;setLoading(true);
    const timer=window.setTimeout(()=>{
      if(active.current!==controller)return;
      active.current=null;
      controller.abort();
      setLoading(false);
      setError("The opening check timed out. Your inputs are still here. Preview again.");
    },10000);
    try{
      const gap=await request<Gap>(apiBase,"/schedule/walk-in-gap-preview",{
        method:"POST",tenant,sessionRef,body,signal:controller.signal,
      });
      if(controller.signal.aborted)return;
      if(!gap||!["candidate","no_fit","active_service","unavailable"].includes(gap.state))
        throw new Error("Could not read the opening.");
      if(gap.state==="candidate"&&(!gap.starts_at||!gap.ends_at||
        !Number.isFinite(Date.parse(gap.starts_at))||!Number.isFinite(Date.parse(gap.ends_at))||
        Date.parse(gap.starts_at)<Date.parse(body.window_start)||Date.parse(gap.ends_at)>Date.parse(body.window_end)||
        Date.parse(gap.ends_at)<=Date.parse(gap.starts_at)))throw new Error("Could not verify the suggested time.");
      if(JSON.stringify(payload(form))!==signature){
        setError("The inputs changed. Preview the opening again.");
        return;
      }
      setReview({gap,signature});
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setError(e instanceof Error?e.message:"Could not check this working window.");
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller&&!controller.signal.aborted){active.current=null;setLoading(false);}
    }
  }
  async function reserve(event:MouseEvent<HTMLButtonElement>){
    const form=event.currentTarget.form;
    if(!form||!canReserve||disabled||active.current||review?.gap.state!=="candidate")return;
    const body=payload(form);
    if(!body||JSON.stringify(body)!==review.signature){
      setReview(null);setError("The inputs changed. Preview the opening again.");return;
    }
    if(!window.confirm("Add at most one unpublished reserve at the first safe opening in this window? "+
      "Only today's open queue can use it. Existing appointments won’t change."))return;
    const controller=new AbortController();
    active.current=controller;setReview(null);setLoading(true);setError("");setNotice("");
    try{
      const slot=await request<{starts_at:string}>(apiBase,"/schedule/walk-in-gap-reserve",{
        method:"POST",tenant,sessionRef,signal:controller.signal,body:{...body,confirm_one_reserve:true},
      });
      if(controller.signal.aborted)return;
      setNotice("Walk-in reserve added for "+formatTime(slot.starts_at,timezone)+" ("+timezone+").");
      onReserved();
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setError(e instanceof Error?e.message:"Could not confirm the reserve. Refresh the queue before retrying.");
    }finally{
      if(active.current===controller&&!controller.signal.aborted){active.current=null;setLoading(false);}
    }
  }

  function useTime(event:MouseEvent<HTMLButtonElement>){
    const form=event.currentTarget.form;
    if(disabled||!form||!review?.gap.starts_at)return;
    if(JSON.stringify(payload(form))!==review.signature){
      setReview(null);setError("The inputs changed. Preview the opening again.");return;
    }
    const field=form.elements.namedItem("start");
    if(field instanceof HTMLInputElement){
      field.value=deviceDateTime(review.gap.starts_at);
      field.focus();setReview(null);setError("");
    }
  }
  return <details className={`sq-panel ${styles.panel}`}>
    <summary>Find a free opening</summary>
    <div className="sq-form">
      <p>Enter a window when the professional can work. A preview does not hold or create a slot.</p>
      <label>Window starts (device local time)<input type="datetime-local" name="gap_window_start"/></label>
      <label>Window ends (device local time)<input type="datetime-local" name="gap_window_end"/></label>
      <button type="button" className="sq-outline" disabled={disabled||loading} onClick={event=>void preview(event)}>
        {loading?"Checking openings.":"Preview walk-in opening"}
      </button>
      {error&&<p className="sq-error" role="alert">{error}</p>}
      {notice&&<p className="sq-positive" role="status">{notice}</p>}
      {review&&(review.gap.state==="candidate"&&review.gap.starts_at&&review.gap.ends_at?
        <div><p role="status">Possible opening: {formatTime(review.gap.starts_at,timezone)} to {formatTime(review.gap.ends_at,timezone)} ({timezone}).</p>
          <button type="button" className="sq-outline" disabled={disabled} onClick={useTime}>Use suggested start</button>
          {canReserve&&<button type="button" className="sq-primary" disabled={disabled||loading}
            onClick={event=>void reserve(event)}>Add first safe reserve</button>}</div>
        :review.gap.state!=="candidate"&&<p role="status">{message[review.gap.state]}</p>)}
    </div>
  </details>;
}
