"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type KioskGrant = {enabled:false;expires_at:null}|{enabled:true;expires_at:string};
type Method = "GET"|"POST"|"DELETE";
const utc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
function receipt(data:unknown,method:Method):{grant:KioskGrant;key?:string}{
  if(typeof data!=="object"||data===null)throw new Error("Invalid kiosk status");
  const row=data as Record<string,unknown>;
  if(row.enabled===false&&row.expires_at===null&&method!=="POST"&&row.kiosk_key===undefined)
    return {grant:{enabled:false,expires_at:null}};
  if(row.enabled!==true||method==="DELETE"||typeof row.expires_at!=="string"||
    !utc.test(row.expires_at)||!Number.isFinite(Date.parse(row.expires_at))||Date.parse(row.expires_at)<=Date.now()||
    new Date(row.expires_at).toISOString().slice(0,19)!==row.expires_at.slice(0,19))throw new Error("Invalid kiosk status");
  const grant={enabled:true,expires_at:row.expires_at} as const;
  if(method==="GET"&&row.kiosk_key===undefined)return {grant};
  if(method==="POST"&&typeof row.kiosk_key==="string"&&/^[A-Za-z0-9_-]{43}$/.test(row.kiosk_key))return {grant,key:row.kiosk_key};
  throw new Error("Invalid kiosk status");
}

type Props={session:Session;tenant:Tenant;laneId:string;disabled:boolean};
function KioskGrantControls({session,tenant,laneId,disabled}:Props){
  const [grant, setGrant] = useState<KioskGrant | null>(null);
  const [link, setLink] = useState("");
  const [pendingMethod, setPendingMethod] = useState<Method|null>(null);
  const busy=pendingMethod!==null;
  const checking=pendingMethod==="GET";
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const acting=useRef<AbortController|null>(null);
  const check=useRef<HTMLButtonElement>(null);
  const stop=useRef<HTMLButtonElement>(null);
  const focusCheck=useRef(false);
  const openLink=useRef<HTMLAnchorElement>(null);
  useEffect(()=>()=>acting.current?.abort(),[]);
  const expires=grant?.expires_at;
  useEffect(()=>{
    if(!expires)return;
    function expire(){
      if(!expires||Date.parse(expires)>Date.now())return;
      if(document.activeElement===openLink.current||document.activeElement===stop.current)focusCheck.current=true;
      setGrant(null);setLink("");setMessage("The kiosk link expired. Check kiosk status to continue.");
    }
    const timer=window.setTimeout(expire,Math.max(1,Date.parse(expires)-Date.now()));
    document.addEventListener("visibilitychange",expire);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",expire);};
  },[expires]);
  useEffect(()=>{
    if(!focusCheck.current||busy)return;
    focusCheck.current=false;
    if(document.activeElement===document.body)check.current?.focus({preventScroll:true});
  },[busy,error,message]);
  const path = "/queue/sessions/" + encodeURIComponent(laneId) + "/kiosk";

  async function update(method:Method){
    if(disabled||acting.current||(method!=="GET"&&!grant))return;
    if(method!=="GET"&&expires&&Date.parse(expires)<=Date.now()){
      setGrant(null);setLink("");setMessage("The kiosk link expired. Check kiosk status to continue.");return;
    }
    if (method === "POST" && grant?.enabled &&
      !window.confirm("Replace the kiosk link? The current kiosk will stop accepting check-ins.")) return;
    const controller=new AbortController();
    acting.current=controller;
    setPendingMethod(method);setError("");setMessage("");setLink("");
    try{
      const data=await request<unknown>(apiBase,path,{
        method,sessionRef:session.session_id,tenant:tenant.id,signal:controller.signal,
      });
      if(controller.signal.aborted)return;
      const result=receipt(data,method);
      if(!result.grant.enabled&&document.activeElement===stop.current)focusCheck.current=true;
      setGrant(result.grant);
      if(result.key){
        setLink(window.location.origin+"/kiosk#"+result.key);
        setMessage("The kiosk link is ready.");
      }else if(method==="DELETE")setMessage("Kiosk check-in stopped.");
      else setMessage(result.grant.enabled?"Kiosk is active. Checking status does not reveal its link.":"Kiosk check-in is off.");
    }catch{
      if(controller.signal.aborted)return;
      focusCheck.current=true;
      setGrant(null);
      setError(method==="GET"?"Could not check the kiosk. Try Check kiosk again.":
        "Could not confirm the change. Check kiosk before changing it again.");
    }finally{
      if(acting.current===controller)acting.current=null;
      if(!controller.signal.aborted)setPendingMethod(null);
    }
  }

  return <details>
    <summary>Walk-in kiosk</summary>
    <div className="sq-form">
      <p>Allow one shared device to issue walk-in tickets for this queue. Anyone with this link can check in, so only open it on a supervised device.</p>
      {error && <p className="sq-error" role="alert">{error}</p>}
      {checking ? <p role="status">Checking kiosk status…</p>
        : message && <p className="sq-positive" role="status">{message}</p>}
      {!checking && grant?.expires_at && <p>Link expires {formatTime(grant.expires_at, tenant.timezone)}</p>}
      <div className="sq-actions">
        <button ref={check} type="button" className="sq-outline" onClick={() => void update("GET")} aria-disabled={disabled || busy}>Check kiosk</button>
        <button type="button" className="sq-primary" onClick={() => void update("POST")} disabled={disabled || busy || !grant}>
          {grant?.enabled ? "Replace kiosk link" : "Enable kiosk"}
        </button>
        {grant?.enabled && <button ref={stop} type="button" className="sq-outline" onClick={() => void update("DELETE")}
          disabled={disabled} aria-disabled={disabled || busy}>Stop kiosk</button>}
        {link && <a ref={openLink} className="sq-outline" href={link} target="_blank" rel="noopener noreferrer"
          onClick={event=>{if(!expires||Date.parse(expires)<=Date.now())event.preventDefault();}}>Open kiosk</a>}
      </div>
    </div>
  </details>;
}

export function KioskControls(props:Props){
  return <KioskGrantControls key={JSON.stringify([props.session.session_id,props.tenant.id,props.laneId])} {...props}/>;
}
