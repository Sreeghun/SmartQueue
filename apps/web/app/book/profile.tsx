"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import { isBusinessId } from "../business/[businessId]/profile-data";
import { publicBusinessResponse } from "../business/[businessId]/public-business-response";
import studioStyles from "./business-profile-studio.module.css";

import { listedHoursValid, OpeningHoursFields, type OpeningInterval } from "./opening-hours";

type Profile = {opening_hours?: OpeningInterval[]; id: string; name: string; description: string; locality: string; rating: number | null; rating_count: number };
type Favorite = { id: string; name: string; category: string };

type ProfileResult =
  | {status:"loading"}
  | {status:"failed"}
  | {status:"ready";profile:Profile};

function PublicBusinessDetails({business}: {business:string}) {
  const [result,setResult]=useState<ProfileResult>({status:"loading"});
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    void request<Profile>(apiBase,`/businesses/${encodeURIComponent(business)}/profile`,{signal})
      .then(profile=>{if(!signal.aborted)setResult({status:"ready",profile});})
      .catch(()=>{if(!signal.aborted)setResult({status:"failed"});});
    return()=>controller.abort();
  },[business,attempt]);
  if(result.status==="loading")return <p role="status">Loading business profile.</p>;
  if(result.status==="failed")return <>
    <p role="alert">Business profile unavailable. You can still check appointment availability.</p>
    <button type="button" className="sq-outline" onClick={()=>{setResult({status:"loading"});setAttempt(value=>value+1);}}>Retry business profile</button>
  </>;
  const {profile}=result;
  const rating=profile.rating;
  const count=profile.rating_count;
  return <>
    <p>{profile.description||"No business description provided."}</p>
    {profile.locality&&<p><strong>Location:</strong> {profile.locality} (business-provided)</p>}
    <p>{count>0&&rating!==null
      ? `${rating.toFixed(1)} out of 5 from ${count} verified ${count===1?"rating":"ratings"} by customers who completed a booking.`
      : "No verified ratings yet."}</p>
  </>;
}

type FavoriteResult =
  | {status:"loading"}
  | {status:"failed";message:string}
  | {status:"ready";saved:boolean};

export function BusinessFavorite({business,session}: {business:string;session:Session}) {
  const [result,setResult]=useState<FavoriteResult>({status:"loading"});
  const [attempt,setAttempt]=useState(0);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [actionFocused,setActionFocused]=useState(false);
  const mutation=useRef<AbortController|null>(null);
  const sessionRef=session.session_id;

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    void request<unknown>(apiBase,"/account/favorites",{sessionRef,signal})
      .then(payload=>{
        if(signal.aborted)return;
        const rows=decodeSavedBusinesses(payload);
        if(!rows)throw new Error("Unreadable saved list");
        setResult({status:"ready",saved:rows.some(row=>row.id===business.toLowerCase())});
      })
      .catch(()=>{if(!signal.aborted)setResult({status:"failed",message:"Could not check whether this business is saved."});});
    return()=>controller.abort();
  },[business,sessionRef,attempt]);
  useEffect(()=>()=>mutation.current?.abort(),[]);

  async function update(saved:boolean) {
    if(mutation.current)return;
    const controller=new AbortController();
    const {signal}=controller;
    mutation.current=controller;
    setBusy(true);
    setNotice("");
    try {
      const next=await request<unknown>(apiBase,`/account/favorites/${encodeURIComponent(business)}`,{
        method:"POST",sessionRef,body:{saved},signal
      });
      if(signal.aborted)return;
      if(!next||typeof next!=="object"||!("saved" in next)||next.saved!==saved)
        throw new Error("Saved status was not confirmed");
      setResult({status:"ready",saved});
      setNotice(saved?"Business saved.":"Business removed from your saved list.");
    } catch (error) {
      if(!signal.aborted)setResult({
        status:"failed",
        message:error instanceof ApiFailure&&error.code==="FAVORITE_LIMIT"
          ?"Your saved list is full. Remove a saved business from your account to make room."
          :"Unable to confirm the change. Check your saved status and try again."
      });
    } finally {
      if(mutation.current===controller)mutation.current=null;
      if(!signal.aborted)setBusy(false);
    }
  }

  const loading=result.status==="loading";
  return <>
    {loading&&<p role="status">Checking saved business status.</p>}
    {result.status==="failed"&&<p role="alert" className="sq-error">{result.message}</p>}
    {(!loading||actionFocused)&&<button type="button" className="sq-outline" style={{minHeight:44}}
      aria-disabled={busy||loading} onFocus={()=>setActionFocused(true)} onBlur={()=>setActionFocused(false)}
      onClick={()=>{
        if(busy||loading)return;
        if(result.status==="failed"){setResult({status:"loading"});setAttempt(value=>value+1);}
        else void update(!result.saved);
      }}>
      {busy?"Updating saved business…":loading?"Checking saved status…":result.status==="failed"
        ?"Retry saved status":result.saved?"Remove saved business":"Save business"}
    </button>}
    {result.status==="ready"&&notice&&<p role="status">{notice}</p>}
    {result.status==="ready"&&result.saved&&<Link href="/account#saved-businesses">View saved businesses</Link>}
  </>;

}

export function BusinessDetails({business,session}: {business:string;session:Session|null}) {
  return <div className="wf-business-details">
    <PublicBusinessDetails key={business} business={business}/>
    {session&&<BusinessFavorite key={session.session_id+":"+business} business={business} session={session}/>}
  </div>;
}

type SavedList =
  | {status:"loading" | "removing" | "reconciling"}
  | {status:"failed";message:string}
  | {status:"ready";rows:Favorite[];notice?:string};

function decodeSavedBusinesses(payload: unknown): Favorite[] | null {
  if(!Array.isArray(payload)||payload.length>100)return null;
  const seen=new Set<string>();
  const rows: Favorite[]=[];
  const validText=(value:unknown,max:number):value is string =>
    typeof value==="string"&&value.length<=2*max&&[...value].length<=max&&value.trim().length>0;
  for(const candidate of payload as unknown[]){
    if(!candidate||typeof candidate!=="object")return null;
    const {id,name,category}=candidate as Record<string,unknown>;
    if(typeof id!=="string"||!isBusinessId(id)||!validText(name,160)||!validText(category,80))return null;
    const normalized=id.toLowerCase();
    if(seen.has(normalized))return null;
    seen.add(normalized);
    rows.push({id:normalized,name,category});
  }
  return rows;
}

export function SavedBusinesses({session}: {session:Session}) {
  return <SavedBusinessesForSession key={session.session_id} sessionRef={session.session_id}/>;
}

// Bound each phase separately: a missing write receipt is not a failed read
// after acknowledged removal. Neither timeout automatically repeats a write.
async function savedAccountRequest(path:string,sessionRef:string,owner:AbortSignal,removing=false){
  const deadline=new AbortController();
  const timer=setTimeout(()=>deadline.abort(),12_000);
  const signal=AbortSignal.any([owner,deadline.signal]);
  try{
    return await request<unknown>(apiBase,path,removing
      ? {sessionRef,signal,method:"POST",body:{saved:false}}
      : {sessionRef,signal});
  }finally{clearTimeout(timer);}
}

function SavedBusinessesForSession({sessionRef}: {sessionRef:string}) {
  const [result,setResult]=useState<SavedList>({status:"loading"});
  const active=useRef<AbortController|null>(null);
  const refresh=useRef<HTMLButtonElement>(null);

  const fetchList=useCallback(async(signal:AbortSignal,removedId?:string)=>{
    const recoveryMessage=removedId
      ?"Business removed. The remaining saved list could not be loaded. Try refreshing."
      :null;
    try{
      const payload=await savedAccountRequest("/account/favorites",sessionRef,signal);
      if(signal.aborted)return;
      const rows=decodeSavedBusinesses(payload);
      if(removedId&&rows?.some(row=>row.id===removedId)){
        setResult({status:"failed",message:"Removal was acknowledged, but the refreshed list still includes that business. Refresh to check its current status."});
        return;
      }
      setResult(rows
        ? {status:"ready",rows,notice:removedId?"Business removed from your saved list.":undefined}
        : {status:"failed",message:recoveryMessage??"Saved businesses could not be read. Try refreshing."});
    }catch(error){
      if(!signal.aborted)setResult({status:"failed",message:recoveryMessage??(error instanceof ApiFailure&&error.message
        ? error.message : "Saved businesses unavailable. Try refreshing.")});
    }
  },[sessionRef]);

  const load=useCallback(async()=>{
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setResult({status:"loading"});
    try{await fetchList(controller.signal);}
    finally{if(active.current===controller)active.current=null;}
  },[fetchList]);

  useEffect(()=>{
    const timer=setTimeout(()=>void load(),0);
    return()=>{
      clearTimeout(timer);
      active.current?.abort();
      active.current=null;
    };
  },[load]);

  async function remove(id:string,button:HTMLButtonElement){
    if(active.current||result.status!=="ready")return;
    const controller=new AbortController();
    const {signal}=controller;
    active.current=controller;
    // The row is hidden while outcome is unknown; keep keyboard focus in this panel.
    if(document.activeElement===button)refresh.current?.focus();
    setResult({status:"removing"});
    try{
      const response=await savedAccountRequest(`/account/favorites/${encodeURIComponent(id)}`,sessionRef,signal,true);
      if(signal.aborted)return;
      if(!response||typeof response!=="object"||!("saved" in response)||response.saved!==false)
        throw new Error("Removal not confirmed");
      setResult({status:"reconciling"});
      await fetchList(signal,id);
    }catch{
      if(!signal.aborted)setResult({status:"failed",message:"Removal couldn’t be confirmed. Refresh the list before trying again."});
    }finally{
      if(active.current===controller)active.current=null;
    }
  }

  const pending=result.status==="loading"||result.status==="removing"||result.status==="reconciling";
  return <section className="sq-panel" id="saved-businesses" aria-labelledby="saved-businesses-title">
    <h2 id="saved-businesses-title">Saved businesses</h2>
    {pending&&<p role="status">{result.status==="removing"?"Removing saved business…":result.status==="reconciling"?"Business removed. Refreshing the remaining saved list…":"Loading saved businesses…"}</p>}
    {result.status==="ready"&&<>
      {result.notice&&<p role="status">{result.notice}</p>}
      {!result.rows.length&&<p>No saved businesses yet.</p>}
      <div className="sq-list">{result.rows.map(row=><article key={row.id}>
        <div><strong>{row.name}</strong><p>{row.category}</p></div>
        <div className="sq-actions">
          <Link className="sq-outline" href={`/business/${row.id}`} aria-label={`Open ${row.name} profile`}>View profile</Link>
          <button type="button" className="sq-outline" aria-label={`Remove ${row.name} from saved businesses`}
            onClick={event=>void remove(row.id,event.currentTarget)}>Remove</button>
        </div>
      </article>)}</div>
    </>}
    {result.status==="failed"&&<p role="alert" className="sq-error">{result.message}</p>}
    <button type="button" ref={refresh} className="sq-outline" aria-disabled={pending}
      onClick={()=>{if(!pending)void load();}}>Refresh saved businesses</button>
  </section>;
}

export function BusinessProfileStudio({tenant,session}:{tenant:Tenant;session:Session}){
  const [description,setDescription]=useState("");
  const [locality,setLocality]=useState("");
  const [hours,setHours]=useState<OpeningInterval[]>([]);
  const [hoursEdited,setHoursEdited]=useState(false);
  const [loadState,setLoadState]=useState<"loading"|"failed"|"ready">("loading");
  const [loadAttempt,setLoadAttempt]=useState(0);
  const retry=useRef<HTMLButtonElement>(null);
  const descriptionInput=useRef<HTMLTextAreaElement>(null);
  const focusLoadedDraft=useRef(false);
  const loaded=loadState==="ready";
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    const signal=AbortSignal.any([c.signal,AbortSignal.timeout(10_000)]);
    void request<unknown>(apiBase,`/businesses/${tenant.id}/profile`,{signal}).then(value=>{
      if(c.signal.aborted)return;
      if(signal.aborted)throw new Error("Profile read timed out");
      const profile=publicBusinessResponse(value,tenant.id);
      focusLoadedDraft.current=!!retry.current&&document.activeElement===retry.current;
      setDescription(profile.description);setLocality(profile.locality);setHours(profile.opening_hours??[]);
      setError("");setLoadState("ready");
    }).catch(()=>{
      if(c.signal.aborted)return;
      setLoadState("failed");
      setError("Could not load the saved public profile. Retry before publishing. Nothing was published.");
    });
    return()=>c.abort();
  },[tenant.id,loadAttempt]);
  useEffect(()=>{
    if(!loaded||!focusLoadedDraft.current)return;
    focusLoadedDraft.current=false;
    if(document.activeElement===document.body)descriptionInput.current?.focus();
  },[loaded]);
  function changeDay(day:number,rows:OpeningInterval[]){
    setHoursEdited(true);
    setHours(current=>[...current.filter(entry=>entry.weekday!==day),...rows]);
  }
  return <section className={`sq-section sq-panel ${studioStyles.panel}`} id="business-profile">
    <h2>Public business profile</h2>
    <p>These details appear to customers. Do not include private staff or patient data. Location is business-provided, not independently verified.</p>
    {!loaded&&<div className={studioStyles.load}>
      {loadState==="loading"&&<p role="status">Checking saved public profile.</p>}
      <button type="button" ref={retry} className="sq-outline" aria-disabled={loadState==="loading"} onClick={()=>{
        if(loadState!=="failed")return;
        setError("");setLoadState("loading");setLoadAttempt(value=>value+1);
      }}>Retry public profile</button>
    </div>}
    <form className="sq-form" onSubmit={async e=>{
      e.preventDefault();
      if(busy||!loaded)return;
      setMessage("");setError("");
      if(!listedHoursValid(hours)){
        setError("Enter up to two ranges starting per day. Opening and closing must differ, and ranges cannot overlap.");return;
      }
      setBusy(true);
      try{
        const result=await request<{opening_hours?:OpeningInterval[]}>(apiBase,"/businesses/profile",{
          sessionRef:session.session_id,tenant:tenant.id,method:"POST",
          body:{description,locality,...(hoursEdited?{opening_hours:hours}:{})},
        });
        setHours(result.opening_hours??[]);setHoursEdited(false);setMessage("Public profile saved.");
      }catch(e){setError(e instanceof Error?e.message:"Could not save profile.");}
      finally{setBusy(false);}
    }}>
      <fieldset disabled={!loaded||busy} className="sq-form">
        <legend>Profile details</legend>
        <label>Business description<textarea ref={descriptionInput} value={description} onChange={e=>setDescription(e.target.value)} maxLength={1000} rows={4}/></label>
        <label>Public locality<input value={locality} onChange={e=>setLocality(e.target.value)} maxLength={200}/></label>
        <details>
          <summary>Listed opening hours</summary>
          <p>Use your business’s local time. These hours are for display only and don’t change bookings or staff schedules. Unlisted days aren’t shown.</p>
          <OpeningHoursFields hours={hours} onChange={changeDay}/>
        </details>
      </fieldset>
      <button className="sq-primary" disabled={!loaded||busy}>Publish details</button>
    </form>
    {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="sq-error">{error}</p>}
  </section>;
}
