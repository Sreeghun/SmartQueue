"use client";

import Link from "next/link";
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import {ShieldCheck} from "lucide-react";
import {PlatformAdminInsights,type PlatformAdminOverview,type RegistrationRange,type VerificationWorkload} from "../../components/platform-admin-insights";
import {ApiFailure,request} from "../../lib/schedule-api";
import {useSession} from "../session-provider";
import styles from "./workspace.module.css";
import {BusinessDirectory} from "./business-directory";
import {SubscriptionStatus} from "./subscription-status";

type View={phase:"loading"|"denied"|"unsupported"|"unavailable"}|{phase:"ready";data:PlatformAdminOverview};
const endpoint="/platform/admin/overview";
const object=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==="object"&&!Array.isArray(value);
const count=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const day=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const instant=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,19)===value.slice(0,19);
const elapsed=(value:unknown):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;

function decodeWorkload(raw:unknown):VerificationWorkload|null{
  if(!object(raw))return null;
  const {periodStart,asOf,completedInPeriod,medianTurnaroundSeconds,pendingAsOfEnd,oldestPendingSeconds}=raw;
  if(!instant(periodStart)||!instant(asOf)||Date.parse(periodStart)>=Date.parse(asOf)||
    !count(completedInPeriod)||!count(pendingAsOfEnd)||
    (medianTurnaroundSeconds!==null&&!elapsed(medianTurnaroundSeconds))||
    (oldestPendingSeconds!==null&&!elapsed(oldestPendingSeconds))||
    (completedInPeriod===0)!==(medianTurnaroundSeconds===null)||
    (pendingAsOfEnd===0)!==(oldestPendingSeconds===null))return null;
  return {periodStart,asOf,completedInPeriod,medianTurnaroundSeconds,pendingAsOfEnd,oldestPendingSeconds};
}
function decode(payload:unknown):PlatformAdminOverview|null {
  if(!object(payload)||!count(payload.registeredBusinesses)||!object(payload.verification)||
    !Array.isArray(payload.registrationTrend)||payload.registrationTrend.length>90||payload.subscriptions!==null)return null;
  const {registeredBusinesses,verification,registrationTrend}=payload;
  const {verified,pending,rejected,notSubmitted}=verification;
  if(!count(verified)||!count(pending)||!count(rejected)||!count(notSubmitted)||
    registeredBusinesses!==verified+pending+rejected+notSubmitted)return null;
  const rows:PlatformAdminOverview["registrationTrend"][number][]=[];
  const seenDays=new Set<string>();
  let total=0;
  for(const point of registrationTrend as unknown[]){
    if(!object(point)||!day(point.day)||!count(point.count)||seenDays.has(point.day))return null;
    seenDays.add(point.day);
    rows.push({day:point.day,count:point.count});
    total+=point.count;
  }
  if(!Number.isSafeInteger(total))return null;
  return {registeredBusinesses,verification:{verified,pending,rejected,notSubmitted},registrationTrend:rows,subscriptions:null,verificationWorkload:decodeWorkload(payload.verificationWorkload)};
}

export function PlatformAdminWorkspace(){
  const {session,epoch,checking,unavailable,logoutPending,expireSession,refreshSession}=useSession();
  return <div className={styles.shell}>
    <header className={styles.header}>
      <span className={styles.brand}>WINTERFELL <small>PLATFORM</small></span>
      <Link href="/account">Account</Link>
    </header>
    <main id="wf-main" tabIndex={-1} className={styles.main}>
      <header className={styles.hero}>
        <p className={styles.kicker}><ShieldCheck size={18} aria-hidden="true"/> Restricted workspace · Local test overview</p>
        <h1>Platform administration</h1>
        <p>Read-only local test totals. Access is checked by the server for this session.</p>
        <p>Verification counts reflect test review decisions only. They do not publicly verify a business.</p>
      </header>
      {checking||logoutPending?<div className={styles.panel}><p role="status">Checking the current session…</p></div>:
        unavailable?<div className={styles.panel}>
          <p role="alert">The secure session could not be checked. No figures were loaded.</p>
          <button type="button" onClick={()=>void refreshSession()}>Retry session check</button>
        </div>:
          session?<Overview key={epoch+":"+session.session_id} sessionRef={session.session_id} onExpired={expireSession}/>:
          <div className={styles.panel}><h2>Sign in required</h2>
            <p>Sign in through your account before checking platform access.</p>
            <Link href="/account">Go to account</Link>
          </div>}
    </main>
  </div>;
}

function Overview({sessionRef,onExpired}:{sessionRef:string;onExpired:(reference:string)=>void}){
  const [view,setView]=useState<View>({phase:"loading"});
  const [registrationRange,setRegistrationRange]=useState<RegistrationRange>(90);
  const active=useRef<AbortController|null>(null);
  const overviewButton=useRef<HTMLButtonElement>(null);
  const insightSnapshot=useRef<HTMLDivElement>(null);
  const restoreControl=useRef<{tag:"BUTTON"|"SUMMARY";label:string}|null>(null);
  useLayoutEffect(()=>{
    if(view.phase==="loading")return;
    const previous=restoreControl.current;
    restoreControl.current=null;
    if(view.phase!=="ready"||!previous||document.activeElement!==overviewButton.current)return;
    const target=Array.from(insightSnapshot.current?.querySelectorAll<HTMLElement>("button,summary")??[])
      .find(control=>control.tagName===previous.tag&&control.textContent?.trim()===previous.label);
    target?.focus();
  },[view]);
  const load=useCallback(async()=>{
    if(active.current)return;
    const controller=new AbortController();
    const {signal}=controller;
    active.current=controller;
    const focused=document.activeElement;
    if(focused&&insightSnapshot.current?.contains(focused)){
      const tag=focused.tagName;
      const label=focused.textContent?.trim();
      restoreControl.current=label&&(tag==="BUTTON"||tag==="SUMMARY")?{tag,label}:null;
      // Hide unverified analytics during the recheck without dropping keyboard focus.
      overviewButton.current?.focus();
    }
    setView({phase:"loading"});
    let timedOut=false;
    const timer=window.setTimeout(()=>{timedOut=true;controller.abort();},12000);
    try{
      // Aggregate-only platform data must use the same origin, not a configurable browser API origin.
      const payload=await request<unknown>("",endpoint,{sessionRef,signal});
      if(active.current!==controller||signal.aborted)return;
      const data=decode(payload);
      setView(data?{phase:"ready",data}:{phase:"unavailable"});
    }catch(error){
      if(active.current!==controller||signal.aborted&&!timedOut)return;
      if(error instanceof ApiFailure){
        if(error.status===401){onExpired(sessionRef);return;}
        if(error.status===403){setView({phase:"denied"});return;}
        if([404,405,501].includes(error.status)){setView({phase:"unsupported"});return;}
      }
      setView({phase:"unavailable"});
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  },[onExpired,sessionRef]);

  useEffect(()=>{
    const first=window.setTimeout(()=>void load(),0);
    const recheck=()=>{if(document.visibilityState==="visible")void load();};
    const interval=window.setInterval(recheck,60000);
    document.addEventListener("visibilitychange",recheck);
    return()=>{
      window.clearTimeout(first);window.clearInterval(interval);
      document.removeEventListener("visibilitychange",recheck);
      active.current?.abort();active.current=null;
    };
  },[load]);

  return <>
    <div className={styles.panel}>
      <div className={styles.readHeader}>
        <h2>Overview</h2>
        <button type="button" ref={overviewButton} aria-disabled={view.phase==="loading"} onClick={()=>void load()}>Refresh overview</button>
      </div>
      {view.phase==="loading"&&<p role="status">Checking platform access and loading the overview…</p>}
      {view.phase==="denied"&&<p role="alert">This account does not have access to platform administration.</p>}
      {view.phase==="unsupported"&&<p role="alert">Platform insights aren’t available in this environment.</p>}
      {view.phase==="unavailable"&&<p role="alert">The overview couldn’t be verified. Refresh to try again.</p>}
      {view.phase==="ready"&&view.data.registeredBusinesses===0&&<p role="status">No businesses are registered.</p>}
    </div>
    {view.phase==="ready"&&<div ref={insightSnapshot} className={styles.insightSnapshot}>
      <PlatformAdminInsights overview={view.data} registrationRange={registrationRange}
        onRegistrationRangeChange={setRegistrationRange}/>
    </div>}
    <SubscriptionStatus sessionRef={sessionRef} onExpired={onExpired}/>
    <BusinessDirectory sessionRef={sessionRef} onExpired={onExpired}/>
  </>;
}
