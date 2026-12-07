"use client";
import { useCallback, useEffect, useState } from "react";
import { apiBase, request } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";

type Profile = { id: string; name: string; description: string; locality: string; rating: number | null; rating_count: number };
type Favorite = { id: string; name: string; category: string };

export function BusinessDetails({ business, session }: { business: string; session: Session | null }) {
  const [profile,setProfile]=useState<Profile|null>(null);
  const [saved,setSaved]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    const c=new AbortController();
    void request<Profile>(apiBase,`/businesses/${business}/profile`,{signal:c.signal}).then(p=>{if(!c.signal.aborted)setProfile(p);}).catch(()=>{if(!c.signal.aborted)setProfile(null);});
    if(session)void request<Favorite[]>(apiBase,"/account/favorites",{sessionRef:session.session_id,signal:c.signal}).then(rows=>{if(!c.signal.aborted){setSaved(rows.some(r=>r.id===business));setLoaded(true);}}).catch(()=>{if(!c.signal.aborted)setLoaded(false);});
    return()=>c.abort();
  },[business,session]);
  return <div className="wf-business-details">{profile?<><p>{profile.description||"No business description provided."}</p>{profile.locality&&<p><strong>Location:</strong> {profile.locality} · Business-provided</p>}<p>{profile.rating_count?`${profile.rating?.toFixed(1)} / 5 · ${profile.rating_count} completed-booking rating(s)`:"No verified ratings yet."}</p></>:<p>Business profile details unavailable.</p>}
    {session&&<button type="button" className="sq-outline" disabled={busy||!loaded} aria-pressed={saved} onClick={async()=>{setBusy(true);setError("");try{const result=await request<{saved:boolean}>(apiBase,`/account/favorites/${business}`,{method:"POST",sessionRef:session.session_id,body:{saved:!saved}});setSaved(result.saved);}catch(e){setError(e instanceof Error?e.message:"Favorite could not be updated.");}finally{setBusy(false);}}}>{saved?"Remove saved business":"Save business"}</button>}{error&&<p role="alert" className="sq-error">{error}</p>}</div>;
}

export function SavedBusinesses({ session }: {session:Session}) {
  const [rows,setRows]=useState<Favorite[]>([]);const [loaded,setLoaded]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const load=useCallback(async(signal?:AbortSignal)=>{try{const data=await request<Favorite[]>(apiBase,"/account/favorites",{sessionRef:session.session_id,signal});if(!signal?.aborted){setRows(data);setLoaded(true);setError("");}}catch(e){if(!signal?.aborted){setRows([]);setLoaded(false);setError(e instanceof Error?e.message:"Saved businesses unavailable.");}}},[session.session_id]);
  useEffect(()=>{const c=new AbortController();const timer=setTimeout(()=>void load(c.signal),0);return()=>{clearTimeout(timer);c.abort();};},[load]);
  return <section className="sq-panel"><h2>Saved businesses</h2>{loaded&&!rows.length&&<p>No saved businesses yet.</p>}<div className="sq-list">{rows.map(r=><article key={r.id}><div><strong>{r.name}</strong><p>{r.category}</p></div><button className="sq-outline" disabled={busy||!loaded} onClick={async()=>{setBusy(true);try{await request(apiBase,`/account/favorites/${r.id}`,{method:"POST",sessionRef:session.session_id,body:{saved:false}});await load();}catch(e){setError(e instanceof Error?e.message:"Could not remove favorite.");}finally{setBusy(false);}}}>Remove</button></article>)}</div>{error&&<p role="alert" className="sq-error">{error}</p>}<button className="sq-outline" disabled={busy} onClick={()=>void load()}>Refresh saved businesses</button></section>;
}

export function RateVisit({ booking, session }: {booking:string;session:Session}) {
  const [stars,setStars]=useState(0);const [loaded,setLoaded]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");
  useEffect(()=>{const c=new AbortController();void request<{stars:number|null}>(apiBase,`/account/ratings/${booking}`,{sessionRef:session.session_id,signal:c.signal}).then(r=>{if(!c.signal.aborted){setStars(r.stars??0);setLoaded(true);}}).catch(()=>{if(!c.signal.aborted)setMessage("Rating unavailable.");});return()=>c.abort();},[booking,session.session_id]);
  return <form className="sq-form" onSubmit={async e=>{e.preventDefault();if(!loaded||busy||stars<1)return;setBusy(true);setMessage("");try{await request(apiBase,`/account/ratings/${booking}`,{method:"POST",sessionRef:session.session_id,body:{stars}});setMessage("Verified rating saved.");}catch(e){setMessage(e instanceof Error?e.message:"Rating failed.");}finally{setBusy(false);}}}><label>Rate completed visit<select value={stars} disabled={busy||!loaded} onChange={e=>setStars(Number(e.target.value))}><option value={0}>Choose rating</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label><button className="sq-outline" disabled={!loaded||busy||stars===0}>Save rating</button>{message&&<p role="status">{message}</p>}</form>;
}

export function BusinessProfileStudio({tenant,session}:{tenant:Tenant;session:Session}){
  const [description,setDescription]=useState("");const [locality,setLocality]=useState("");const [loaded,setLoaded]=useState(false);const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");
  useEffect(()=>{const c=new AbortController();void request<Profile>(apiBase,`/businesses/${tenant.id}/profile`,{signal:c.signal}).then(r=>{if(!c.signal.aborted){setDescription(r.description);setLocality(r.locality);setLoaded(true);}}).catch(()=>{if(!c.signal.aborted)setMessage("Profile unavailable.");});return()=>c.abort();},[tenant.id]);
  return <section className="sq-section sq-panel" id="business-profile"><h2>Public business profile</h2><p>These details appear to customers. Do not include private staff or patient data. Location is business-provided, not independently verified.</p><form className="sq-form" onSubmit={async e=>{e.preventDefault();if(busy||!loaded)return;setBusy(true);setMessage("");try{await request(apiBase,"/businesses/profile",{sessionRef:session.session_id,tenant:tenant.id,method:"POST",body:{description,locality}});setMessage("Public profile saved.");}catch(e){setMessage(e instanceof Error?e.message:"Could not save profile.");}finally{setBusy(false);}}}><label>Business description<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={1000} rows={4}/></label><label>Public locality<input value={locality} onChange={e=>setLocality(e.target.value)} maxLength={200}/></label><button className="sq-primary" disabled={!loaded||busy}>Publish details</button></form>{message&&<p role="status">{message}</p>}</section>;
}
