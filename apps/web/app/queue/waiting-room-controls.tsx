"use client";

import { useEffect, useRef, useState } from "react";
import { apiBase, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Station = {counter:string;internal_name:string};
type Display = ({enabled:false;expires_at:null}|{enabled:true;expires_at:string}) & {stations:Station[]};
type Method = "GET"|"POST"|"DELETE";
const utc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const record=(data:unknown):data is Record<string,unknown>=>typeof data==="object"&&data!==null&&!Array.isArray(data);

function receipt(data:unknown,method:Method):{state:Display;key?:string}{
  if(!record(data)||!Array.isArray(data.stations))throw new Error("Invalid display status");
  const seen=new Set<string>();
  const stations=data.stations.map((row:unknown)=>{
    if(!record(row)||typeof row.counter!=="string"||!/^Counter [1-9]\d*$/.test(row.counter)||seen.has(row.counter)||
       typeof row.internal_name!=="string"||!row.internal_name.trim()||Array.from(row.internal_name).length>60)
      throw new Error("Invalid station label");
    seen.add(row.counter);
    return {counter:row.counter,internal_name:row.internal_name};
  });
  if(data.enabled===false&&data.expires_at===null&&method!=="POST"&&data.display_key===undefined)
    return {state:{enabled:false,expires_at:null,stations}};
  if(data.enabled!==true||method==="DELETE"||typeof data.expires_at!=="string"||
    !utc.test(data.expires_at)||!Number.isFinite(Date.parse(data.expires_at))||Date.parse(data.expires_at)<=Date.now()||
    new Date(data.expires_at).toISOString().slice(0,19)!==data.expires_at.slice(0,19))throw new Error("Invalid display status");
  const state={enabled:true,expires_at:data.expires_at,stations} as const;
  if(method==="GET"&&data.display_key===undefined)return {state};
  if(method==="POST"&&typeof data.display_key==="string"&&/^[A-Za-z0-9_-]{43}$/.test(data.display_key))
    return {state,key:data.display_key};
  throw new Error("Invalid display status");
}

type Props={session:Session;tenant:Tenant;laneId:string;disabled:boolean};

function DisplayGrantControls({session,tenant,laneId,disabled}:Props){
  const [state,setState]=useState<Display|null>(null);
  const [link,setLink]=useState("");
  const [pendingMethod,setPendingMethod]=useState<Method|null>(null);
  const busy=pendingMethod!==null;
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const requestInFlight=useRef<AbortController|null>(null);
  const revision=useRef(0);
  const check=useRef<HTMLButtonElement>(null);
  const opener=useRef<HTMLAnchorElement>(null);
  const stop=useRef<HTMLButtonElement>(null);
  const clipboard=useRef<HTMLButtonElement>(null);
  const focusCheck=useRef(false);
  const path="/queue/sessions/"+encodeURIComponent(laneId)+"/display";
  const expiry=state?.expires_at;

  useEffect(()=>()=>{requestInFlight.current?.abort();revision.current++;},[]);
  useEffect(()=>{
    if(!expiry)return;
    function expire(){
      if(!expiry||Date.parse(expiry)>Date.now())return;
      if(document.activeElement===opener.current||document.activeElement===clipboard.current||document.activeElement===stop.current)focusCheck.current=true;
      revision.current++;
      setState(null);setLink("");setNote("The display link expired. Check display to continue.");
    }
    const timer=window.setTimeout(expire,Math.max(1,Date.parse(expiry)-Date.now()));
    document.addEventListener("visibilitychange",expire);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",expire);};
  },[expiry]);
  useEffect(()=>{
    if(!focusCheck.current||busy)return;
    focusCheck.current=false;
    if(document.activeElement===document.body)check.current?.focus({preventScroll:true});
  },[busy,error,note]);

  async function update(method:Method){
    if(disabled||requestInFlight.current||(method!=="GET"&&!state))return;
    if(method!=="GET"&&expiry&&Date.parse(expiry)<=Date.now()){
      revision.current++;setState(null);setLink("");setNote("The display link expired. Check display to continue.");return;
    }
    if(method==="POST"&&state?.enabled&&!window.confirm("Replace the link? The old screen will stop updating."))return;
    const controller=new AbortController();
    requestInFlight.current=controller;
    revision.current++;
    setPendingMethod(method);setError("");setNote("");setLink("");
    try{
      const data=await request<unknown>(apiBase,path,{method,sessionRef:session.session_id,tenant:tenant.id,signal:controller.signal});
      if(controller.signal.aborted)return;
      const result=receipt(data,method);
      if(!result.state.enabled&&document.activeElement===stop.current)focusCheck.current=true;
      setState(result.state);
      if(result.key){
        setLink(window.location.origin+"/waiting-room#"+result.key);
        setNote("New waiting-room link is ready.");
      }else if(method==="DELETE")setNote("Waiting-room display stopped.");
      else setNote(result.state.enabled?"The display is active. Checking status does not reveal its link.":"The display is off.");
    }catch{
      if(controller.signal.aborted)return;
      setState(null);focusCheck.current=true;
      setError(method==="GET"?"Could not check the display. Try Check display again.":
        "Could not confirm the change. Check display before changing it again.");
    }finally{
      if(requestInFlight.current===controller)requestInFlight.current=null;
      if(!controller.signal.aborted)setPendingMethod(null);
    }
  }

  async function copy(){
    if(disabled||requestInFlight.current||!link||!expiry||Date.parse(expiry)<=Date.now())return;
    const started=revision.current;
    try{
      await navigator.clipboard.writeText(link);
      if(started===revision.current)setNote("Waiting-room link copied.");
    }catch{
      if(started===revision.current)setNote("Copy was unavailable. Open the waiting-room display instead.");
    }
  }

  return <details>
    <summary>Waiting-room display</summary>
    <div className="sq-form">
      <p>Show only called walk-in numbers and numbered counters. A link ends when stopped, when the queue closes, or by the end of the business day.</p>
      {error&&<p className="sq-error" role="alert">{error}</p>}
      <p role="status" className={note?"sq-positive":pendingMethod?undefined:"sr-only"}>
        {pendingMethod==="GET"?"Checking waiting-room display status.":pendingMethod?"Updating waiting-room display.":note}
      </p>
      {expiry&&<p>Link expires {formatTime(expiry,tenant.timezone)}</p>}
      {!!state?.stations.length&&<ul>{state.stations.map(s=><li key={s.counter} style={{overflowWrap:"anywhere"}}>{s.counter} = {s.internal_name}</li>)}</ul>}
      <div className="sq-actions">
        <button ref={check} type="button" className="sq-outline" onClick={()=>void update("GET")}
          aria-disabled={disabled||busy}>Check display</button>
        <button type="button" className="sq-primary" onClick={()=>void update("POST")}
          disabled={disabled||!state} aria-disabled={disabled||busy||!state}>{state?.enabled?"Replace display link":"Enable display"}</button>
        {state?.enabled&&<button ref={stop} type="button" className="sq-outline" onClick={()=>void update("DELETE")}
          disabled={disabled} aria-disabled={disabled||busy}>Stop display</button>}
        {link&&<><a ref={opener} className="sq-outline" href={link} target="_blank" rel="noopener noreferrer"
          onClick={event=>{if(disabled||requestInFlight.current||!expiry||Date.parse(expiry)<=Date.now())event.preventDefault();}}>Open waiting-room display</a>
          <button ref={clipboard} type="button" className="sq-outline" disabled={disabled||busy} onClick={()=>void copy()}>Copy link</button></>}
      </div>
    </div>
  </details>;
}

export function WaitingRoomControls(props:Props){
  return <DisplayGrantControls key={JSON.stringify([props.session.session_id,props.tenant.id,props.laneId])} {...props}/>;
}
