"use client";

import {useEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";

type Profile={id:string;name:string};
const endpoint="/account/dependents";

export function DependentProfiles({sessionRef,onExpired}:{sessionRef:string;onExpired:()=>void}){
  const [profiles,setProfiles]=useState<Profile[]|null>(null);
  const [name,setName]=useState("");
  const [authority,setAuthority]=useState(false);
  const [review,setReview]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const operation=useRef<AbortController|null>(null);

  useEffect(()=>()=>operation.current?.abort(),[]);

  async function load(signal:AbortSignal){
    const result=await request<{items:Profile[]}>(apiBase,endpoint,{sessionRef,signal});
    if(!Array.isArray(result.items))throw new Error("Could not load dependent profiles.");
    if(!signal.aborted)setProfiles(result.items);
  }

  async function run(task:(signal:AbortSignal)=>Promise<void>,write=false){
    if(operation.current)return;
    const controller=new AbortController();
    const {signal}=controller;
    operation.current=controller;
    setBusy(true);setError("");setNotice("");
    try{await task(signal);}
    catch(cause){
      if(signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      const uncertain=!(cause instanceof ApiFailure)||cause.status>=500||cause.status===408;
      if(write&&uncertain){
        setProfiles(null);
        setReview(null);
        setError("The change was not confirmed. Check the profile list before trying again.");
        try{await load(signal);}catch(reload){
          if(!signal.aborted&&reload instanceof ApiFailure&&reload.status===401)onExpired();
        }
      }else{
        setError(cause instanceof Error?cause.message:"Could not update dependent profiles.");
      }
    }finally{
      if(operation.current===controller)operation.current=null;
      if(!signal.aborted)setBusy(false);
    }
  }

  function create(){
    const cleaned=name.trim();
    if(!profiles||!authority||!cleaned||cleaned.length>80)return;
    void run(async signal=>{
      const added=await request<Profile>(apiBase,endpoint,{
        method:"POST",sessionRef,signal,body:{name:cleaned,confirm_authority:true},
      });
      if(signal.aborted)return;
      setProfiles(old=>old?[...old.filter(profile=>profile.id!==added.id),added]:[added]);
      setName("");setAuthority(false);setReview(null);setNotice("Dependent profile added.");
    },true);
  }

  function archive(profile:Profile){
    if(review!==profile.id)return;
    void run(async signal=>{
      await request<void>(apiBase,endpoint+"/"+encodeURIComponent(profile.id),{method:"DELETE",sessionRef,signal});
      if(signal.aborted)return;
      setProfiles(old=>old?.filter(item=>item.id!==profile.id)??null);
      setReview(null);setNotice("Profile archived. Existing appointments were not changed.");
    },true);
  }

  return <details id="dependents" className="sq-panel wf-config-card" onToggle={event=>{
    if(event.currentTarget.open&&profiles===null&&!error)void run(load);
  }}>
    <summary>Dependent profiles</summary>
    <p>Add someone you are authorized to book for. Profiles are private to your account.</p>
    <p>Use a name only. Do not enter contact details, dates of birth or medical information.</p>
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p role="status" className="sq-positive">{notice}</p>}
    {profiles===null?(busy?<p role="status">Loading dependent profiles.</p>:
      <button type="button" className="sq-outline" onClick={()=>void run(load)}>Load dependent profiles</button>):<>
      {!profiles.length?<p>No active dependent profiles.</p>:<div className="sq-list">
        {profiles.map(profile=><article key={profile.id}><div><strong>{profile.name}</strong>
          {review===profile.id&&<p>Archive this profile? You cannot select it for new appointments. Existing appointments stay booked.</p>}
        </div><div className="sq-actions">{review===profile.id?<>
          <button type="button" className="sq-outline" disabled={busy} onClick={()=>setReview(null)}>Keep profile</button>
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>archive(profile)}>Confirm archive</button>
        </>:<button type="button" className="sq-outline" disabled={busy} aria-label={"Archive "+profile.name} onClick={()=>setReview(profile.id)}>Archive</button>}</div></article>)}
      </div>}
      <form className="sq-form" onSubmit={event=>{event.preventDefault();create();}}>
        <label>Dependent name<input autoComplete="off" required maxLength={80} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/></label>
        <label className="sq-check"><input type="checkbox" checked={authority} disabled={busy} required onChange={event=>setAuthority(event.target.checked)}/> I confirm I have permission to book appointments for this person.</label>
        <button type="submit" className="sq-primary" disabled={busy||!authority||!name.trim()}>Add dependent</button>
      </form>
    </>}
  </details>;
}
