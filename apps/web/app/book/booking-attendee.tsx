"use client";

import Link from "next/link";
import {useEffect,useEffectEvent,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import type {Dependent,Session} from "../../lib/schedule-api";

export function BookingAttendee({session,selected,disabled,onSelect,onExpired}:{
  session:Session;selected:string;disabled:boolean;onSelect:(id:string,name:string)=>void;onExpired:()=>void;
}){
  const [profiles,setProfiles]=useState<Dependent[]|null>(null);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const expired=useEffectEvent(()=>onExpired());
  const sessionRef=session.session_id;
  useEffect(()=>{
    const controller=new AbortController();
    request<{items:Dependent[]}>(apiBase,"/account/dependents",{sessionRef,signal:controller.signal})
      .then(result=>{
        if(controller.signal.aborted)return;
        if(!Array.isArray(result?.items))throw new Error("Saved profiles could not be loaded.");
        setProfiles(result.items);setError("");
      }).catch(cause=>{
        if(controller.signal.aborted)return;
        if(cause instanceof ApiFailure&&cause.status===401){expired();return;}
        setError(cause instanceof Error?cause.message:"Saved profiles could not be loaded.");
      });
    return()=>controller.abort();
  },[sessionRef,reload]);

  return <div>
    <label>Who is this appointment for?
      <select value={selected} disabled={disabled} onChange={event=>{
        const id=event.target.value;
        onSelect(id,profiles?.find(profile=>profile.id===id)?.name??"Myself");
      }}>
        <option value="">Myself</option>
        {selected&&!profiles?.some(profile=>profile.id===selected)&&<option value={selected}>Selected profile (check availability)</option>}
        {profiles?.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </select>
    </label>
    {error?<p role="status">{error} <button className="sq-outline" type="button" disabled={disabled} onClick={()=>setReload(n=>n+1)}>Retry profiles</button></p>:
      profiles===null?<small>Loading saved profiles.</small>:null}
    <p><Link href="/account#dependents">Manage dependent profiles</Link></p>
  </div>;
}
