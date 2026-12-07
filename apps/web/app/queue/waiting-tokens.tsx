"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Token = { id:string; token_number:number; status:string; version:number };

export function WaitingTokens({session,tenant,laneId,serviceName,disabled,onExpired}:{
  session:Session; tenant:Tenant; laneId:string; serviceName:string; disabled:boolean; onExpired:()=>void;
}){
  const path=`/queue/sessions/${encodeURIComponent(laneId)}/tokens`;
  const [open,setOpen]=useState(false);
  const [tokens,setTokens]=useState<Token[]|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const attempt=useRef("");
  const working=useRef(false);
  const generation=useRef(0);
  const invalidate=useCallback(()=>{generation.current++;},[]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const version=++generation.current;
    try{
      const rows=await request<Token[]>(apiBase,path,{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(!signal?.aborted&&version===generation.current){setTokens(rows);setError("");}
    }catch(e){
      if(signal?.aborted||version!==generation.current)return;
      setTokens(null);setError(e instanceof Error?e.message:"Waiting tokens are unavailable.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
    }
  },[path,session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const initial=setTimeout(()=>void refresh(controller.signal),0);
    const poll=setInterval(()=>{if(!working.current)void refresh(controller.signal);},20000);
    return()=>{clearTimeout(initial);clearInterval(poll);controller.abort();invalidate();};
  },[open,refresh,invalidate]);

  async function change(token?:Token){
    if(disabled||working.current||tokens===null)return;
    if(token&&!window.confirm(`Cancel waiting token ${tokenLabel(token.token_number)}?`))return;
    working.current=true;invalidate();setBusy(true);setError("");setNotice("");
    try{
      const scope={sessionRef:session.session_id,tenant:tenant.id};
      if(token){
        await request<Token>(apiBase,`${path}/${encodeURIComponent(token.id)}/cancel`,
          {...scope,method:"PATCH",body:{expected_version:token.version}});
        setNotice(`Cancelled ${tokenLabel(token.token_number)}.`);
      }else{
        if(!attempt.current)attempt.current=crypto.randomUUID();
        const result=await request<Token>(apiBase,path,{...scope,method:"POST",key:attempt.current});
        attempt.current="";
        setNotice(`Issued waiting token ${tokenLabel(result.token_number)}.`);
      }
      await refresh();
    }catch(e){
      const detail=e instanceof Error?e.message:"The request could not be confirmed. Try again.";
      if(e instanceof ApiFailure){
        if(e.status===401)onExpired();
        else if([403,404,409].includes(e.status))await refresh();
      }
      setError(detail);
    }finally{working.current=false;setBusy(false);}
  }
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Waiting tokens for {serviceName}</summary>
    <p>Adding a walk-in here does not reserve an appointment or call the customer to a counter.</p>
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {notice&&<p className="sq-positive" role="status">{notice}</p>}
    {open&&tokens===null&&!error&&<p role="status">Loading waiting tokens.</p>}
    {tokens?.length===0&&<p>No waiting tokens.</p>}
    {tokens&&tokens.length>0&&<ol>{tokens.map(token=><li key={token.id}>
      <strong>{tokenLabel(token.token_number)}</strong>{" "}
      <button type="button" className="sq-outline" disabled={disabled||busy} aria-label={`Cancel ${tokenLabel(token.token_number)}`}
        onClick={()=>void change(token)}>Cancel</button>
    </li>)}</ol>}
    <div className="sq-actions">
      <button type="button" className="sq-primary" disabled={disabled||busy||tokens===null}
        onClick={()=>void change()}>{busy?"Saving.":"Issue general walk-in token"}</button>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh waiting tokens</button>
    </div>
  </details>;
}
