"use client";

import {useEffect,useRef,useState} from "react";
import type {MouseEvent} from "react";
import {apiBase,ApiFailure,deviceDateTime,formatTime,request} from "../../lib/schedule-api";

type Gap={state:"candidate"|"no_fit"|"active_service"|"unavailable";starts_at:string|null;ends_at:string|null};
type Review={signature:string;gap:Gap};
const message={
  no_fit:"No gap is long enough in this working window.",
  active_service:"The selected professional or resource has ongoing work. Confirm its status first.",
  unavailable:"This window could not be checked. Try a smaller window.",
};

export function WalkInGapPreview({service,tenant,sessionRef,timezone,disabled,onExpired}:{
  service:string;tenant:string;sessionRef:string;timezone:string;disabled:boolean;onExpired:()=>void;
}){
  const [review,setReview]=useState<Review|null>(null);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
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
    setReview(null);setError("");
    if(!body){setError("Choose a professional and enter the working window first.");return;}
    const controller=new AbortController();
    active.current=controller;setLoading(true);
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
      setReview({gap,signature:JSON.stringify(body)});
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setError(e instanceof Error?e.message:"Could not check this working window.");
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
  return <details className="sq-panel">
    <summary>Find a free opening</summary>
    <div className="sq-form">
      <p>Enter a window when the professional can work. A preview does not hold or create a slot.</p>
      <label>Window starts (device local time)<input type="datetime-local" name="gap_window_start"/></label>
      <label>Window ends (device local time)<input type="datetime-local" name="gap_window_end"/></label>
      <button type="button" className="sq-outline" disabled={disabled||loading} onClick={event=>void preview(event)}>
        {loading?"Checking openings.":"Preview walk-in opening"}
      </button>
      {error&&<p className="sq-error" role="alert">{error}</p>}
      {review&&(review.gap.state==="candidate"&&review.gap.starts_at&&review.gap.ends_at?
        <div><p role="status">Possible opening: {formatTime(review.gap.starts_at,timezone)} to {formatTime(review.gap.ends_at,timezone)} ({timezone}).</p>
          <button type="button" className="sq-outline" disabled={disabled} onClick={useTime}>Use suggested start</button></div>
        :review.gap.state!=="candidate"&&<p role="status">{message[review.gap.state]}</p>)}
    </div>
  </details>;
}
