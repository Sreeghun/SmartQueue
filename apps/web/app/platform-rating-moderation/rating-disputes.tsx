"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";

type Rating = {review_ref:string; rating_version:number; stars:number};
type Report = Rating & {reason:"eligibility_concern"|"integrity_concern"; disposition:null|"dismissed"|"hidden"|"superseded"};
type PlatformReport = Report & {business:string; can_hide:boolean};
type Props = {sessionRef:string; tenant?:string; onExpired:()=>void};
const staff="/staff/rating-disputes";
const platform="/platform/rating-disputes";
const reasons={eligibility_concern:"Eligibility concern",integrity_concern:"Integrity concern"} as const;
const statuses={dismissed:"Closed without a rating change",hidden:"Hidden by an independent reviewer",superseded:"Closed because the rating changed"} as const;
const allowedHosts=new Set(["127.0.0.1","localhost","[::1]"]);
const noSubscription=()=>()=>{};
const local=()=>{
  if(typeof window==="undefined"||!allowedHosts.has(location.hostname))return false;
  try{
    const url=new URL(apiBase||location.origin,location.origin);
    return ["http:","https:"].includes(url.protocol)&&allowedHosts.has(url.hostname)&&!url.username&&!url.password;
  }catch{return false;}
};
const key=(row:Rating)=>row.review_ref+":"+row.rating_version;

export function RatingDisputes(props:Props){
  const available=useSyncExternalStore(noSubscription,local,()=>false);
  if(process.env.NODE_ENV!=="development"||
     process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_RATING_MODERATION_TEST!=="true"||!available)return null;
  return <Disputes {...props}/>;
}

function Disputes({sessionRef,tenant,onExpired}:Props){
  const [open,setOpen]=useState(false);
  const [ratings,setRatings]=useState<Rating[]>([]);
  const [history,setHistory]=useState<Report[]>([]);
  const [pending,setPending]=useState<PlatformReport[]>([]);
  const [selected,setSelected]=useState<Rating|null>(null);
  const [reload,setReload]=useState(0);
  const [busy,setBusy]=useState(false);
  const [ready,setReady]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const action=useRef<AbortController|null>(null);
  const expired=useEffectEvent(()=>onExpired());
  const endpoint=tenant?staff:platform;
  useEffect(()=>()=>action.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    const scope={sessionRef,tenant,signal:ctrl.signal};
    const report=()=>{
      if(!ctrl.signal.aborted)setReady(true);
    };
    const reads=tenant?
      Promise.all([request<Rating[]>(apiBase,staff+"/ratings",scope),request<Report[]>(apiBase,staff,scope)]).then(([rows,events])=>{
        if(!ctrl.signal.aborted){setRatings(rows);setHistory(events);report();}
      }):
      request<PlatformReport[]>(apiBase,platform,scope).then(rows=>{
        if(!ctrl.signal.aborted){setPending(rows);report();}
      });
    void reads.catch(cause=>{
      if(ctrl.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401)expired();
      else setError(cause instanceof Error?cause.message:"Could not load rating disputes.");
    });
    return()=>ctrl.abort();
  },[open,reload,sessionRef,tenant]);

  function refresh(){
    setSelected(null);setReady(false);setReload(n=>n+1);
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selected||!ready||action.current||!local())return;
    const value=new FormData(event.currentTarget).get("decision");
    const item=pending.find(row=>key(row)===key(selected));
    if(tenant ? value!=="eligibility_concern"&&value!=="integrity_concern" :
       value!=="dismiss"&&(value!=="hide"||!item?.can_hide))return;
    const controller=new AbortController();action.current=controller;setBusy(true);setError("");setNotice("");
    try{
      const row=await request<Report>(apiBase,endpoint+"/"+encodeURIComponent(selected.review_ref)+(tenant?"":"/decision"),{
        method:"PUT",tenant,sessionRef,signal:controller.signal,body:{rating_version:selected.rating_version,
          ...(tenant?{reason:value}:{decision:value})},
      });
      if(controller.signal.aborted)return;
      if(row.review_ref!==selected.review_ref||row.rating_version!==selected.rating_version)
        throw new Error("Could not confirm the result.");
      setNotice(tenant?"Report filed. The public rating did not change.":"Independent review recorded.");
      refresh();
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      refresh();
      setError(cause instanceof ApiFailure?cause.message:"Could not confirm the result. Check reports before retrying.");
    }finally{
      if(!controller.signal.aborted){action.current=null;setBusy(false);}
    }
  }
  const review=pending.find(row=>selected&&key(row)===key(selected));
  const candidates=ratings.filter(row=>!history.some(existing=>key(existing)===key(row)));
  return <details className="sq-panel wf-config-card" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{tenant?"Report a rating (test only)":"Rating dispute queue (test only)"}</summary>
    {open&&<>
      <p>{tenant?"Only an independent reviewer can change public visibility. Reports contain no customer details.":
        "Review only these recorded concerns. An older rating version can be closed, but not hidden."}</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>{setError("");setNotice("");refresh();}}>
        Refresh disputes
      </button>
      {!ready&&!error&&<p role="status">Loading disputes.</p>}
      {ready&&tenant&&<>
        {!candidates.length?<p>No recent ratings are available to report.</p>:<ul className="sq-list">
          {candidates.map(row=><li key={key(row)}>{row.stars} of 5 stars · ref {row.review_ref.slice(0,8)}{" "}
            <button type="button" className="sq-outline" disabled={busy} onClick={()=>setSelected(row)}>Review report</button>
          </li>)}</ul>}
        {!!history.length&&<><h3>Your reports</h3><ul className="sq-list">{history.map(row=><li key={key(row)}>
          {row.stars} of 5 stars · ref {row.review_ref.slice(0,8)} · {reasons[row.reason]} · {row.disposition?statuses[row.disposition]:"Awaiting independent review"}
        </li>)}</ul></>}
      </>}
      {ready&&!tenant&&(!pending.length?<p>No eligible reports to review.</p>:<ul className="sq-list">{pending.map(row=>
        <li key={key(row)}><strong>{row.business}</strong> · {row.stars} of 5 stars · {reasons[row.reason]}{" "}
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>setSelected(row)}>Review dispute</button></li>
      )}</ul>)}
      {selected&&<form key={key(selected)} className="sq-form" aria-label="Confirm dispute action" onSubmit={e=>void submit(e)}>
        <p>{selected.stars} of 5 stars · ref {selected.review_ref.slice(0,8)} · version {selected.rating_version}</p>
        <label> {tenant?"Reason for reporting":"Dispute resolution"}<select name="decision" required defaultValue="" disabled={busy}>
          <option value="">Choose</option>
          {tenant?Object.entries(reasons).map(([code,label])=><option value={code} key={code}>{label}</option>):
            <><option value="dismiss">{review?.can_hide?"Close without hiding":"Close outdated report"}</option>
              {review?.can_hide&&<option value="hide">Hide rating from public average</option>}</>}
        </select></label>
        <button className="sq-primary" disabled={busy}>{tenant?"Confirm report":"Confirm resolution"}</button>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button>
      </form>}
      {notice&&<p role="status">{notice}</p>}
      {error&&<p role="alert" className="sq-error">{error}</p>}
    </>}
  </details>;
}
