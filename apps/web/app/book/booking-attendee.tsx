"use client";

import Link from "next/link";
import {useEffect,useEffectEvent,useId,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import type {Dependent,Session} from "../../lib/schedule-api";

type ProfileList={phase:"loading"}|{phase:"ready";items:Dependent[]}|{phase:"failed";message:string};
const readError="Saved profiles could not be loaded.";
const readTimeoutMs=10_000;

function readProfiles(payload:unknown):Dependent[] {
  if(!payload||typeof payload!=="object"||!("items" in payload)||!Array.isArray(payload.items)||payload.items.length>10)
    throw new Error(readError);
  const ids=new Set<string>();
  return (payload.items as unknown[]).map(row=>{
    if(!row||typeof row!=="object"||!("id" in row)||!("name" in row)||
      typeof row.id!=="string"||!/^[a-z0-9_-]{1,80}$/i.test(row.id)||ids.has(row.id)||
      typeof row.name!=="string"||!row.name.trim()||Array.from(row.name).length>80||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(row.name))throw new Error(readError);
    ids.add(row.id);
    return {id:row.id,name:row.name};
  });
}

export function BookingAttendee({session,selected,disabled,onSelect,onExpired}:{
  session:Session;selected:string;disabled:boolean;onSelect:(id:string,name:string)=>void;onExpired:()=>void;
}){
  const [list,setList]=useState<ProfileList>({phase:"loading"});
  const [reload,setReload]=useState(0);
  const [retryFocused,setRetryFocused]=useState(false);
  const expired=useEffectEvent(()=>onExpired());
  const sessionRef=session.session_id;
  const hint=useId();
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      if(controller.signal.aborted)return;
      controller.abort();
      setList({phase:"failed",message:"The saved profile check took too long."});
    },readTimeoutMs);
    request<unknown>(apiBase,"/account/dependents",{sessionRef,signal:controller.signal})
      .then(result=>{
        if(!controller.signal.aborted)setList({phase:"ready",items:readProfiles(result)});
      }).catch(cause=>{
        if(controller.signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401){expired();return;}
        setList({phase:"failed",message:readError});
      }).finally(()=>clearTimeout(timer));
    return()=>{clearTimeout(timer);controller.abort();};
  },[sessionRef,reload]);

  const profiles=list.phase==="ready"?list.items:[];
  const hintText=list.phase==="loading"?"Loading saved profiles.":list.phase==="failed"?list.message:
    profiles.length===0?"No saved dependent profiles. You can book for yourself.":null;
  return <div>
    <label>Who is this appointment for?
      <select value={selected} disabled={disabled} aria-describedby={hintText?hint:undefined} onChange={event=>{
        const id=event.target.value;
        const profile=profiles.find(row=>row.id===id);
        if(!id)onSelect("","Myself");
        else if(profile)onSelect(profile.id,profile.name);
      }}>
        <option value="">Myself</option>
        {selected&&!profiles.some(profile=>profile.id===selected)&&<option value={selected}>Selected profile (check availability)</option>}
        {profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </select>
    </label>
    {hintText&&<p role="status" id={hint}>{hintText}</p>}
    {(list.phase==="failed"||retryFocused)&&<button type="button" className="sq-outline" style={{minHeight:44}}
      aria-disabled={disabled||list.phase==="loading"} onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
      onClick={()=>{
        if(disabled||list.phase==="loading")return;
        setList({phase:"loading"});setReload(value=>value+1);
      }}>Retry profiles</button>}
    <p><Link href="/account#dependents">Manage dependent profiles</Link></p>
  </div>;
}
