"use client";

import {useEffect,useRef,useState} from "react";
import {ApiFailure,apiBase,request} from "../../lib/schedule-api";
import {QrSymbol} from "../queue/qr-symbol";
import {useSession} from "../session-provider";

import {validAppointmentQr} from "../../../../packages/schedule-client/appointment-qr";
import type {AppointmentQrCredential,AppointmentQrMode} from "../../../../packages/schedule-client/appointment-qr";
import {safeAppointmentTime} from "../../../../packages/schedule-client/appointment-history";

export function AppointmentCheckInCode({bookingId,sessionRef,mode,timezone}:{bookingId:string;sessionRef:string;mode:AppointmentQrMode;timezone:string}){
  const {expireSession}=useSession();
  const [credential,setCredential]=useState<AppointmentQrCredential|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(!credential)return;
    let timer:number;
    const expire=()=>{
      const remaining=Date.parse(credential.expires_at)-Date.now();
      if(remaining>0){timer=window.setTimeout(expire,Math.min(remaining,2_147_483_647));return;}
      setCredential(null);
      setNotice("This appointment code expired. Generate a new one if the visit is still eligible.");
    };
    expire();
    return ()=>window.clearTimeout(timer);
  },[credential]);

  async function issue(){
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(true);
    setNotice("");
    try{
      const result=await request<AppointmentQrCredential>(apiBase,`/schedule/bookings/${encodeURIComponent(bookingId)}/check-in-code${mode==="appointment-day"?"?appointment_day=true":""}`,{
        method:"POST",sessionRef,signal:controller.signal,
      });
      if(controller.signal.aborted)return;
      if(!validAppointmentQr(result,Date.now(),mode))throw new Error("This check-in code is unavailable.");
      setCredential(result);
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
      <figcaption>{mode==="appointment-day"
        ?`Show this one-time code at reception on your appointment day. It starts working ${safeAppointmentTime(credential.valid_from,timezone)??"on that day"} (${timezone}). Getting another code replaces this one.`
        :"Show this one-time code to reception. It expires after five minutes."}</figcaption>
      <label>Appointment code<input readOnly value={credential.code} autoComplete="off" spellCheck={false}
        onFocus={event=>event.currentTarget.select()}/></label>
      <button type="button" className="sq-outline" onClick={()=>setCredential(null)}>Hide check-in code</button>
    </figure>:<button type="button" className="sq-outline" disabled={busy} onClick={()=>void issue()}>
      {busy?"Generating code…":mode==="appointment-day"?"Get QR for appointment day":"Show check-in QR"}
    </button>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
