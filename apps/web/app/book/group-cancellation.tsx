"use client";

import {useEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import type {GroupBookingReceipt} from "../../lib/schedule-api";
import {groupCancellationInput,groupCancellationPath} from "../../../../packages/schedule-client/group-cancellation";

export function GroupCancellation({group,sessionRef,onCancelled,onExpired}:{
  group:GroupBookingReceipt;sessionRef:string;onCancelled:()=>void;onExpired:()=>void;
}){
  const [clock]=useState(Date.now);
  const [confirming,setConfirming]=useState(false);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [error,setError]=useState("");
  const running=useRef<AbortController|null>(null);
  useEffect(()=>()=>running.current?.abort(),[]);
  const eligible=groupCancellationInput(group,clock)!==null;
  if(!eligible)return null;

  async function submit(){
    if(running.current||done)return;
    const body=groupCancellationInput(group,Date.now());
    if(!body){setError("A booking is no longer eligible. Refresh the group before trying again.");return;}
    const controller=new AbortController();
    running.current=controller;
    setBusy(true);setError("");
    try{
      await request(apiBase,groupCancellationPath(group.id),{method:"POST",body,sessionRef,signal:controller.signal});
      if(!controller.signal.aborted){setConfirming(false);setDone(true);onCancelled();}
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)onExpired();
      else setError(cause instanceof Error?cause.message:"Could not confirm the cancellation. Retry or refresh.");
    }finally{
      running.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  return <div className="sq-form">
    {done?<p role="status">All appointments in this group were cancelled.</p>:confirming?<fieldset>
      <legend>Cancel all {group.items.length} appointments?</legend>
      <p>This releases every time in the group, not just one appointment.</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>setConfirming(false)}>Keep appointments</button>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>void submit()}>{busy?"Cancelling…":"Confirm group cancellation"}</button>
    </fieldset>:<button type="button" className="sq-outline" onClick={()=>{setError("");setConfirming(true);}}>Cancel entire group</button>}
    {error&&<p className="sq-error" role="alert">{error}</p>}
  </div>;
}
