"use client";

import {useEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,request} from "../../lib/schedule-api";
import {QrSymbol} from "../queue/qr-symbol";
import {useSession} from "../session-provider";

type Credential={code:string;expires_at:string};

export function AppointmentCheckInCode({bookingId,sessionRef}:{bookingId:string;sessionRef:string}){
  const {expireSession}=useSession();
  const [credential,setCredential]=useState<Credential|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(!credential)return;
    const timer=window.setTimeout(()=>{
      setCredential(null);
      setNotice("The appointment code expired. Generate a new one at reception.");
    },Math.max(0,Date.parse(credential.expires_at)-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[credential]);

  async function issue(){
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setNotice("");
    try{
      const result=await request<Credential>(apiBase,`/schedule/bookings/${bookingId}/check-in-code`,{
        method:"POST",sessionRef,signal:controller.signal,
      });
      if(!controller.signal.aborted)setCredential(result);
    }catch(error){
      if(controller.signal.aborted)return;
      if(error instanceof ApiFailure&&error.status===401)expireSession(sessionRef);
      setNotice(error instanceof Error?error.message:"Unable to generate an appointment code.");
    }finally{
      active.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <div>
    {credential?<figure className="wf-ticket-qr">
      <QrSymbol value={credential.code} label="Appointment check-in QR code"/>
      <figcaption>Show this code to reception. It expires after five minutes.</figcaption>
      <label>Appointment code<input readOnly value={credential.code} autoComplete="off" spellCheck={false}
        onFocus={event=>event.currentTarget.select()}/></label>
      <button type="button" className="sq-outline" onClick={()=>setCredential(null)}>Hide check-in code</button>
    </figure>:<button type="button" className="sq-outline" disabled={busy} onClick={()=>void issue()}>
      {busy?"Generating code…":"Show check-in QR"}
    </button>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
