"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import { isBusinessId } from "../business/[businessId]/profile-data";

import { weekdays, type OpeningInterval } from "./opening-hours";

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
  const mutation=useRef<AbortController|null>(null);
  const sessionRef=session.session_id;

  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    void request<Favorite[]>(apiBase,"/account/favorites",{sessionRef,signal})
      .then(rows=>{if(!signal.aborted)setResult({status:"ready",saved:rows.some(row=>row.id===business)});})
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
      const next=await request<{saved:boolean}>(apiBase,`/account/favorites/${encodeURIComponent(business)}`,{
        method:"POST",sessionRef,body:{saved},signal
      });
      if(signal.aborted)return;
      setResult({status:"ready",saved:next.saved});
      setNotice(next.saved?"Business saved.":"Business removed from your saved list.");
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

  if(result.status==="loading")return <p role="status">Checking saved business status.</p>;
  if(result.status==="failed")return <>
    <p role="alert" className="sq-error">{result.message}</p>
    <button type="button" className="sq-outline" onClick={()=>{setResult({status:"loading"});setAttempt(value=>value+1);}}>Retry saved status</button>
  </>;
  return <>
    <button type="button" className="sq-outline" disabled={busy} onClick={()=>void update(!result.saved)}>
      {busy?"Updating saved business…":result.saved?"Remove saved business":"Save business"}
    </button>
    {notice&&<p role="status">{notice}</p>}
    {result.saved&&<Link href="/account#saved-businesses">View saved businesses</Link>}
  </>;
}

export function BusinessDetails({business,session}: {business:string;session:Session|null}) {
  return <div className="wf-business-details">
    <PublicBusinessDetails key={business} business={business}/>
    {session&&<BusinessFavorite key={session.session_id+":"+business} business={business} session={session}/>}
  </div>;
}

export function SavedBusinesses({ session }: {session:Session}) {
  const [rows,setRows]=useState<Favorite[]>([]);const [loaded,setLoaded]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const load=useCallback(async(signal?:AbortSignal)=>{try{const data=await request<Favorite[]>(apiBase,"/account/favorites",{sessionRef:session.session_id,signal});if(!signal?.aborted){setRows(data);setLoaded(true);setError("");}}catch(e){if(!signal?.aborted){setRows([]);setLoaded(false);setError(e instanceof Error?e.message:"Saved businesses unavailable.");}}},[session.session_id]);
  useEffect(()=>{const c=new AbortController();const timer=setTimeout(()=>void load(c.signal),0);return()=>{clearTimeout(timer);c.abort();};},[load]);
  return <section className="sq-panel" id="saved-businesses" aria-labelledby="saved-businesses-title"><h2 id="saved-businesses-title">Saved businesses</h2>{!loaded&&!error&&<p role="status">Loading saved businesses…</p>}{loaded&&!rows.length&&<p>No saved businesses yet.</p>}<div className="sq-list">{rows.map(r=><article key={r.id}><div><strong>{r.name}</strong><p>{r.category}</p></div><div className="sq-actions">{isBusinessId(r.id)&&<Link className="sq-outline" href={`/business/${r.id.toLowerCase()}`} aria-label={`Open ${r.name} profile`}>View profile</Link>}<button className="sq-outline" aria-label={`Remove ${r.name} from saved businesses`} disabled={busy||!loaded} onClick={async()=>{setBusy(true);try{await request(apiBase,`/account/favorites/${r.id}`,{method:"POST",sessionRef:session.session_id,body:{saved:false}});await load();}catch(e){setError(e instanceof Error?e.message:"Could not remove favorite.");}finally{setBusy(false);}}}>Remove</button></div></article>)}</div>{error&&<p role="alert" className="sq-error">{error}</p>}<button className="sq-outline" disabled={busy} onClick={()=>void load()}>Refresh saved businesses</button></section>;
}

export function RateVisit({ booking, session }: {booking:string;session:Session}) {
  const [stars,setStars]=useState(0);const [loaded,setLoaded]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");
  useEffect(()=>{const c=new AbortController();void request<{stars:number|null}>(apiBase,`/account/ratings/${booking}`,{sessionRef:session.session_id,signal:c.signal}).then(r=>{if(!c.signal.aborted){setStars(r.stars??0);setLoaded(true);}}).catch(()=>{if(!c.signal.aborted)setMessage("Rating unavailable.");});return()=>c.abort();},[booking,session.session_id]);
  return <form className="sq-form" onSubmit={async e=>{e.preventDefault();if(!loaded||busy||stars<1)return;setBusy(true);setMessage("");try{await request(apiBase,`/account/ratings/${booking}`,{method:"POST",sessionRef:session.session_id,body:{stars}});setMessage("Verified rating saved.");}catch(e){setMessage(e instanceof Error?e.message:"Rating failed.");}finally{setBusy(false);}}}><label>Rate completed visit<select value={stars} disabled={busy||!loaded} onChange={e=>setStars(Number(e.target.value))}><option value={0}>Choose rating</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label><button className="sq-outline" disabled={!loaded||busy||stars===0}>Save rating</button>{message&&<p role="status">{message}</p>}</form>;
}

export function BusinessProfileStudio({tenant,session}:{tenant:Tenant;session:Session}){
  const [description,setDescription]=useState("");
  const [locality,setLocality]=useState("");
  const [hours,setHours]=useState<OpeningInterval[]>([]);
  const [hoursEdited,setHoursEdited]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    void request<Profile>(apiBase,`/businesses/${tenant.id}/profile`,{signal:c.signal}).then(r=>{
      if(c.signal.aborted)return;
      setDescription(r.description);setLocality(r.locality);setHours(r.opening_hours??[]);setLoaded(true);
    }).catch(()=>{if(!c.signal.aborted)setError("Profile unavailable.");});
    return()=>c.abort();
  },[tenant.id]);
  function changeDay(day:number,row:OpeningInterval|null){
    setHoursEdited(true);
    setHours(current=>[...current.filter(entry=>entry.weekday!==day),...(row?[row]:[])]);
  }
  return <section className="sq-section sq-panel" id="business-profile">
    <h2>Public business profile</h2>
    <p>These details appear to customers. Do not include private staff or patient data. Location is business-provided, not independently verified.</p>
    <form className="sq-form" onSubmit={async e=>{
      e.preventDefault();
      if(busy||!loaded)return;
      setMessage("");setError("");
      if(hours.some(row=>!row.opens_at||!row.closes_at||row.opens_at>=row.closes_at)){
        setError("Each listed day needs an opening time before its closing time.");return;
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
        <label>Business description<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={1000} rows={4}/></label>
        <label>Public locality<input value={locality} onChange={e=>setLocality(e.target.value)} maxLength={200}/></label>
        <details>
          <summary>Listed opening hours</summary>
          <p>Use your business’s local time. These hours are for display only and don’t change bookings or staff schedules. Unlisted days aren’t shown.</p>
          {weekdays.map((name,weekday)=>{
            const row=hours.find(entry=>entry.weekday===weekday);
            return <fieldset key={name} className="sq-form">
              <legend>{name}</legend>
              <label><input type="checkbox" aria-label={`List ${name} hours`} checked={!!row} onChange={e=>changeDay(weekday,e.target.checked?{weekday,opens_at:"",closes_at:""}:null)}/> List hours</label>
              {row&&<>
                <label>Opens<input type="time" aria-label={`${name} opens`} required value={row.opens_at} onChange={e=>changeDay(weekday,{...row,opens_at:e.target.value})}/></label>
                <label>Closes<input type="time" aria-label={`${name} closes`} required value={row.closes_at} onChange={e=>changeDay(weekday,{...row,closes_at:e.target.value})}/></label>
              </>}
            </fieldset>;
          })}
        </details>
      </fieldset>
      <button className="sq-primary" disabled={!loaded||busy}>Publish details</button>
    </form>
    {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="sq-error">{error}</p>}
  </section>;
}
