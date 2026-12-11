"use client";

import {useCallback,useEffect,useId,useRef,useState} from "react";
import {ApiFailure,request} from "../../lib/schedule-api";
import styles from "./workspace.module.css";

const fields=[
  ["active","Active"],
  ["grace","In grace period"],
  ["expired","Expired"],
  ["noPaidPeriod","No paid period"],
] as const;
type Snapshot={asOf:string;activeExpiringWithinSevenDays:number}&Record<(typeof fields)[number][0],number>;
type View={phase:"idle"|"loading"|"denied"|"unsupported"|"unavailable"}|{phase:"ready";data:Snapshot};
const stamp=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"UTC"});
const cutoffStamp=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"medium",timeZone:"UTC"});
const renewalWindowMs=7*24*60*60*1000;
const number=new Intl.NumberFormat("en-IN");
const percent=new Intl.NumberFormat("en-IN",{style:"percent",maximumFractionDigits:1});

function decode(value:unknown):Snapshot|null{
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const {asOf,active,grace,expired,noPaidPeriod,activeExpiringWithinSevenDays}=value as Record<string,unknown>;
  if(typeof asOf!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(asOf)||
    !Number.isFinite(Date.parse(asOf))||new Date(asOf).toISOString().slice(0,19)!==asOf.slice(0,19))return null;
  const count=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
  if(!count(active)||!count(grace)||!count(expired)||!count(noPaidPeriod)||
    !count(activeExpiringWithinSevenDays)||activeExpiringWithinSevenDays>active||
    !Number.isSafeInteger(active+grace+expired+noPaidPeriod))return null;
  return {asOf,active,grace,expired,noPaidPeriod,activeExpiringWithinSevenDays};
}

function LedgerComposition({snapshot}:{snapshot:Snapshot}){
  const total=snapshot.active+snapshot.grace+snapshot.expired+snapshot.noPaidPeriod;
  if(total===0)return null;
  const current=snapshot.active+snapshot.grace;
  const fraction=current/total;
  const share=fraction>0&&fraction<.001?"less than 0.1%":
    fraction>.999&&current<total?"more than 99.9%":percent.format(fraction);
  return <div className={styles.ledgerComposition}>
    <p><strong>{share}</strong> active or in grace</p>
    <div className={styles.ledgerTrack} aria-hidden="true"><div style={{inlineSize:`${fraction*100}%`}}/></div>
    <p>{number.format(current)} of {number.format(total)} businesses tracked in the test ledger at the time above.</p>
  </div>;
}

function RenewalWorkload({snapshot}:{snapshot:Snapshot}){
  const cutoff=Date.parse(snapshot.asOf)+renewalWindowMs;
  return <div className={styles.renewalWorkload}>
    <h3>Renewal workload</h3>
    <p>{snapshot.active===0?"No active subscriptions to check for expiry.":<>
      Expiring in the next 7 days: <strong>{number.format(snapshot.activeExpiringWithinSevenDays)}</strong> of {number.format(snapshot.active)} active subscriptions.
    </>}</p>
    {snapshot.active>0&&<p className={styles.renewalBoundary}>
      Includes active periods ending after the snapshot through <strong>{cutoffStamp.format(cutoff)} UTC</strong>, inclusive. Shown to the second.
    </p>}
    <p>Already in grace: <strong>{number.format(snapshot.grace)}</strong>. These are not included in the upcoming expiry count.</p>
    <p className={styles.renewalBoundary}>This snapshot does not show whether renewal reminders were sent.</p>
  </div>;
}

export function SubscriptionStatus({sessionRef,onExpired}:{sessionRef:string;onExpired:(reference:string)=>void}){
  const id=useId();
  const [view,setView]=useState<View>({phase:"idle"});
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    const clear=()=>{active.current?.abort();active.current=null;};
    const reset=()=>{clear();setView({phase:"idle"});};
    const onVisibility=()=>{
      if(document.visibilityState!=="visible")reset();
    };
    const onPageShow=(event:PageTransitionEvent)=>{
      if(event.persisted)reset();
    };
    document.addEventListener("visibilitychange",onVisibility);
    window.addEventListener("pagehide",reset);
    window.addEventListener("pageshow",onPageShow);
    return ()=>{
      clear();
      document.removeEventListener("visibilitychange",onVisibility);
      window.removeEventListener("pagehide",reset);
      window.removeEventListener("pageshow",onPageShow);
    };
  },[]);

  const load=useCallback(async()=>{
    if(active.current||document.visibilityState!=="visible")return;
    const controller=new AbortController(),{signal}=controller;
    active.current=controller;
    setView({phase:"loading"});
    let timedOut=false;
    const timer=window.setTimeout(()=>{timedOut=true;controller.abort();},12000);
    try{
      const payload=await request<unknown>("","/platform/admin/subscription-status",{sessionRef,signal});
      if(active.current!==controller||signal.aborted)return;
      const data=decode(payload);
      setView(data?{phase:"ready",data}:{phase:"unavailable"});
    }catch(error){
      if(active.current!==controller||(signal.aborted&&!timedOut))return;
      if(error instanceof ApiFailure){
        if(error.status===401){onExpired(sessionRef);return;}
        if(error.status===403){setView({phase:"denied"});return;}
        if(error.status===404){setView({phase:"unsupported"});return;}
      }
      setView({phase:"unavailable"});
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  },[onExpired,sessionRef]);

  const loading=view.phase==="loading";
  const ready=view.phase==="ready"?view.data:null;
  const empty=ready&&ready.active+ready.grace+ready.expired+ready.noPaidPeriod===0;
  return <section className={styles.panel} aria-labelledby={id}>
    <div className={styles.readHeader}>
      <h2 id={id}>Subscription status</h2>
      <button type="button" aria-disabled={loading} onClick={()=>void load()}>
        {view.phase==="idle"?"Show subscription status":"Refresh subscription status"}
      </button>
    </div>
    <p>Local test only. These counts describe subscription periods in the test ledger, not workspace access, revenue, payments or registrations.</p>
    <div role="status" aria-atomic="true">
      {loading&&"Checking subscription status…"}
      {ready&&<>As of (UTC): <time dateTime={ready.asOf}>{stamp.format(Date.parse(ready.asOf))}</time></>}
      {empty&&<div className={styles.emptyLedger}>
        <p><strong>No businesses are tracked in the test ledger at this snapshot.</strong></p>
        <p>There are no subscription counts or renewal figures to report.</p>
      </div>}
    </div>
    {view.phase==="denied"&&<p role="alert">This account cannot view subscription status.</p>}
    {view.phase==="unsupported"&&<p role="alert">Subscription status isn’t available in this environment.</p>}
    {view.phase==="unavailable"&&<p role="alert">Subscription status couldn’t be verified. Refresh to try again.</p>}
    {ready&&!empty&&<>
    <dl className={styles.subscriptionMetrics}>
      {fields.map(([key,label])=><div key={key}><dt>{label}</dt><dd>{number.format(ready[key])}</dd></div>)}
    </dl>
    <LedgerComposition snapshot={ready}/>
    <RenewalWorkload snapshot={ready}/>
    </>}
  </section>;
}
