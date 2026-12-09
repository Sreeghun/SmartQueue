"use client";

import Link from "next/link";
import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import {useSession} from "../session-provider";
import styles from "../platform-verification/workspace.module.css";
import {RatingDisputes} from "./rating-disputes";

const hosts=new Set(["127.0.0.1","localhost","[::1]"]);
const noSubscription=()=>()=>{};
const path="/platform/rating-moderation";
const reasonLabels={
  eligibility_invalid:"Rating eligibility was invalid",
  integrity_issue:"Rating integrity issue",
  restored_after_review:"Restored after review",
} as const;
type Reason=keyof typeof reasonLabels;
type Rating={review_ref:string;business:string;stars:number;hidden:boolean;review_version:number};
type State={status:"loading"|"failed"|"denied"}|{status:"ready";rows:Rating[]};

function localStack(){
  if(typeof window==="undefined"||!hosts.has(window.location.hostname))return false;
  try{
    const url=new URL(apiBase||location.origin,location.origin);
    return ["http:","https:"].includes(url.protocol)&&hosts.has(url.hostname)&&!url.username&&!url.password;
  }catch{return false;}
}
function isRating(data:unknown):data is Rating{
  if(typeof data!=="object"||data===null)return false;
  const r=data as Partial<Rating>;
  return typeof r.review_ref==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.review_ref)
    &&typeof r.business==="string"&&r.business.length>0&&r.business.length<=160
    &&typeof r.stars==="number"&&Number.isInteger(r.stars)&&r.stars>=1&&r.stars<=5
    &&typeof r.hidden==="boolean"&&typeof r.review_version==="number"
    &&Number.isSafeInteger(r.review_version)&&r.review_version>0;
}

export function RatingModerationWorkspace(){
  const allowed=useSyncExternalStore(noSubscription,localStack,()=>false);
  const {session,checking,unavailable,expireSession,refreshSession}=useSession();
  return <main id="wf-main" className={"sq-shell "+styles.workspace}>
    <header className={styles.heading}>
      <span>WINTERFELL / LOCAL TEST ONLY</span>
      <h1>Rating moderation</h1>
      <p>Review numeric ratings from completed bookings. Hiding excludes a rating from the public average without deleting it.</p>
    </header>
    {!allowed?<p role="status">Available only on the local test stack.</p>:
      checking?<p role="status">Checking your session.</p>:
      unavailable?<p role="alert">Could not check your session. <button type="button" className="sq-outline" onClick={()=>void refreshSession()}>Retry</button></p>:
      !session?<p>Sign in with a test reviewer account on the <Link href="/account">Account page</Link>.</p>:
      <div key={session.session_id}><RatingDisputes sessionRef={session.session_id} onExpired={()=>expireSession(session.session_id)}/><ModerationList sessionRef={session.session_id} onExpired={expireSession}/></div>}
  </main>;
}

function ModerationList({sessionRef,onExpired}:{sessionRef:string;onExpired:(ref:string)=>void}){
  const [state,setState]=useState<State>({status:"loading"});
  const [revision,setRevision]=useState(0);
  const [selected,setSelected]=useState<Rating|null>(null);
  const [reason,setReason]=useState<Reason|"">("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const write=useRef<AbortController|null>(null);
  const confirmHeading=useRef<HTMLHeadingElement|null>(null);
  const refreshButton=useRef<HTMLButtonElement|null>(null);
  const trigger=useRef<HTMLButtonElement|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void request<unknown>(apiBase,path,{sessionRef,signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;
      if(!Array.isArray(data)||data.length>50||!data.every(isRating)||new Set(data.map(r=>r.review_ref)).size!==data.length){
        setState({status:"failed"});return;
      }
      setState({status:"ready",rows:data});
    }).catch((cause:unknown)=>{
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)onExpired(sessionRef);
      setState({status:cause instanceof ApiFailure&&[403,404].includes(cause.status)?"denied":"failed"});
    });
    return ()=>controller.abort();
  },[onExpired,revision,sessionRef]);
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{if(selected)confirmHeading.current?.focus();},[selected]);

  function reload(){
    setSelected(null);setReason("");setState({status:"loading"});setRevision(n=>n+1);
  }
  async function submit(){
    if(!selected||!reason||write.current||!localStack())return;
    const hidden=!selected.hidden;
    if(hidden===(reason==="restored_after_review"))return;
    const controller=new AbortController();write.current=controller;setBusy(true);
    setError("");setNotice("");
    try{
      const result=await request<unknown>(apiBase,path+"/"+selected.review_ref+"/decision",{
        method:"POST",sessionRef,signal:controller.signal,
        body:{hidden,reason,expected_version:selected.review_version},
      });
      if(controller.signal.aborted)return;
      if(!isRating(result)||result.review_ref!==selected.review_ref||result.hidden!==hidden
         ||result.review_version!==selected.review_version+1)throw new Error("Could not verify the decision.");
      setNotice(hidden?"Rating hidden from the public average.":"Rating restored to the public average.");
      reload();refreshButton.current?.focus();
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired(sessionRef);return;}
      if(cause instanceof ApiFailure&&cause.status===403){
        setSelected(null);setReason("");setState({status:"denied"});return;
      }
      // The server may have applied a request whose reply was interrupted. Read again before another decision.
      reload();
      setError(cause instanceof ApiFailure&&cause.status===409?
        "The rating changed. Review the refreshed rating before trying again.":
        "The decision was not confirmed. Review the refreshed list before trying again.");
    }finally{
      if(!controller.signal.aborted){write.current=null;setBusy(false);}
    }
  }
  return <section className="sq-panel" aria-label="Rating review list">
    <button type="button" ref={refreshButton} className="sq-outline" disabled={busy} onClick={()=>{setNotice("");setError("");reload();}}>Refresh ratings</button>
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="sq-error">{error}</p>}
    {state.status==="denied"&&<p role="alert">This test account does not have rating reviewer access.</p>}
    {state.status==="loading"&&<p role="status">Loading ratings.</p>}
    {state.status==="failed"&&<p role="alert">Could not load ratings. Try refreshing.</p>}
    {state.status==="ready"&&<div className="sq-list">
      {!state.rows.length&&<p>No ratings are available to review.</p>}
      {state.rows.map(r=><article key={r.review_ref}>
        <div><h2>{r.business}</h2><p>{r.stars} of 5 stars · {r.hidden?"Hidden":"Public"}</p></div>
        <button type="button" className="sq-outline" disabled={busy||selected!==null} onClick={e=>{
          trigger.current=e.currentTarget;setSelected(r);setReason("");setNotice("");setError("");
        }}>{r.hidden?"Review restore":"Review hide"}</button>
      </article>)}
    </div>}
    {selected&&<form className="sq-form" aria-label="Confirm rating decision" onSubmit={e=>{e.preventDefault();void submit();}}>
      <h2 ref={confirmHeading} tabIndex={-1}>{selected.hidden?"Restore":"Hide"} {selected.stars}-star rating for {selected.business}?</h2>
      <label>Moderation reason
        <select required disabled={busy} value={reason} onChange={e=>{
          const value=e.target.value;
          if(value===""||Object.hasOwn(reasonLabels,value))setReason(value as Reason|"");
        }}>
          <option value="">Choose a reason</option>
          {(selected.hidden?["restored_after_review"] as const:["eligibility_invalid","integrity_issue"] as const)
            .map(key=><option key={key} value={key}>{reasonLabels[key]}</option>)}
        </select>
      </label>
      <div className="sq-actions">
        <button type="submit" className="sq-primary" disabled={!reason||busy}>{selected.hidden?"Confirm restore":"Confirm hide"}</button>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>{setSelected(null);setReason("");requestAnimationFrame(()=>trigger.current?.focus());}}>Cancel</button>
      </div>
    </form>}
  </section>;
}
