"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./group-booking.module.css";
import type {GroupBookingReceipt} from "../../lib/schedule-api";
import {groupCancellationInput,groupCancellationPath} from "../../../../packages/schedule-client/group-cancellation";

export function GroupCancellation({group,sessionRef,onCheckReceipt,onExpired}:{
  group:GroupBookingReceipt;sessionRef:string;onCheckReceipt:()=>void;onExpired:()=>void;
}){
  const [clock]=useState(Date.now);
  const [confirming,setConfirming]=useState(false);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [error,setError]=useState("");
  const running=useRef<AbortController|null>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const keep=useRef<HTMLButtonElement>(null);
  const restoreFocus=useRef(false);
  useLayoutEffect(()=>{
    if(!restoreFocus.current)return;
    restoreFocus.current=false;
    (confirming?keep.current:opener.current)?.focus();
  },[confirming]);
  function dismiss(){
    if(busy||uncertain)return;
    restoreFocus.current=true;
    setConfirming(false);
  }
  useEffect(()=>()=>running.current?.abort(),[]);
  const eligible=groupCancellationInput(group,clock)!==null;
  if(!eligible)return null;

  async function submit(){
    if(running.current||uncertain)return;
    const body=groupCancellationInput(group,Date.now());
    if(!body){setUncertain(true);setError("A booking may no longer be eligible. Check the group receipt to see its current status.");return;}
    const controller=new AbortController();
    running.current=controller;
    setBusy(true);setError("");
    try{
      await request(apiBase,groupCancellationPath(group.id),{method:"POST",body,sessionRef,signal:controller.signal});
      // An HTTP response is not the saved receipt. Recheck before showing a cancellation.
      if(!controller.signal.aborted)onCheckReceipt();
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)onExpired();
      else{
        setUncertain(true);
        setError("We couldn’t confirm the group cancellation. Check the group receipt before trying again.");
      }
    }finally{
      running.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  return <div className="sq-form">
    {confirming?<fieldset className={styles.cancellationReview} onKeyDown={event=>{
      if(event.key==="Escape"&&!busy&&!uncertain){event.preventDefault();event.stopPropagation();dismiss();}
    }}>
      <legend>Cancel all {group.items.length} appointments?</legend>
      <p>This releases every time in the group, not just one appointment.</p>
      <div className={`sq-actions ${styles.cancellationActions}`}>
      {!uncertain&&<button ref={keep} type="button" className="sq-outline" disabled={busy} onClick={dismiss}>Keep appointments</button>}
      <button type="button" className="sq-outline" aria-disabled={busy||uncertain} onClick={()=>void submit()}>{busy?"Cancelling…":"Confirm group cancellation"}</button>
      {uncertain&&<button type="button" className="sq-outline" style={{minHeight:44}}
        onClick={onCheckReceipt}>Check group receipt</button>}
      </div>
    </fieldset>:<button ref={opener} type="button" className={`sq-outline ${styles.cancellationOpener}`} onClick={()=>{
      restoreFocus.current=true;setError("");setConfirming(true);
    }}>Cancel entire group</button>}
    {error&&<p className="sq-error" role="alert">{error}</p>}
  </div>;
}
