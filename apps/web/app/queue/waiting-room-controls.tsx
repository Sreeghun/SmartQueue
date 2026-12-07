"use client";

import { useState } from "react";
import { apiBase, formatTime, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Display = {enabled:boolean;expires_at:string|null;stations:{counter:string;internal_name:string}[];display_key?:string};

export function WaitingRoomControls({session,tenant,laneId,disabled}:{
  session:Session;tenant:Tenant;laneId:string;disabled:boolean;
}){
  const [state,setState]=useState<Display|null>(null);
  const [link,setLink]=useState("");
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const path="/queue/sessions/"+encodeURIComponent(laneId)+"/display";

  async function update(method:"GET"|"POST"|"DELETE"){
    if(disabled||busy)return;
    if(method==="POST" && state?.enabled && !window.confirm("Replace the link? The old screen will stop updating."))return;
    setBusy(true);setError("");setNote("");
    try{
      const result=await request<Display>(apiBase,path,{method,sessionRef:session.session_id,tenant:tenant.id});
      setState(result);
      if(result.display_key){
        setLink(window.location.origin+"/waiting-room#"+result.display_key);
        setNote("New waiting-room link is ready.");
      }else if(!result.enabled||method==="DELETE"){
        setLink("");
        if(method==="DELETE")setNote("Waiting-room display stopped.");
      }
    }catch(e){
      setLink("");
      setError(e instanceof Error?e.message:"Display settings unavailable.");
    }finally{setBusy(false);}
  }

  async function copy(){
    try{await navigator.clipboard.writeText(link);setNote("Waiting-room link copied.");}
    catch{setNote("Copy was unavailable. Open the waiting-room display instead.");}
  }

  return <details>
    <summary>Waiting-room display</summary>
    <div className="sq-form">
      <p>Show only called walk-in numbers and numbered counters. A link ends when stopped, when the queue closes, or by the end of the business day.</p>
      {error&&<p className="sq-error" role="alert">{error}</p>}
      {note&&<p className="sq-positive" role="status">{note}</p>}
      {state?.expires_at&&<p>Link expires {formatTime(state.expires_at,tenant.timezone)}</p>}
      {!!state?.stations.length&&<ul>{state.stations.map(s=><li key={s.counter}>{s.counter} = {s.internal_name}</li>)}</ul>}
      <div className="sq-actions">
        <button type="button" className="sq-outline" onClick={()=>void update("GET")} disabled={disabled||busy}>Check display</button>
        <button type="button" className="sq-primary" onClick={()=>void update("POST")}
          disabled={disabled||busy||!state}>{state?.enabled?"Replace display link":"Enable display"}</button>
        {state?.enabled&&<button type="button" className="sq-outline" onClick={()=>void update("DELETE")}
          disabled={disabled||busy}>Stop display</button>}
        {link&&<><a className="sq-outline" href={link} target="_blank" rel="noreferrer">Open waiting-room display</a>
          <button type="button" className="sq-outline" onClick={()=>void copy()}>Copy link</button></>}
      </div>
    </div>
  </details>;
}
