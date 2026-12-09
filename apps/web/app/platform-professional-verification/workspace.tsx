"use client";

import Link from "next/link";
import {useEffect,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import {useSession} from "../session-provider";
import styles from "../platform-verification/workspace.module.css";

const endpoint="/platform/professional-verification/test-pending";
const loopback=new Set(["localhost","127.0.0.1","[::1]"]);
const noSubscription=()=>()=>{};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Row={tenant_id:string;professional_id:string;business_name:string;professional_name:string;specialty:string;submitted_at:string};
type Result={phase:"loading"|"denied"|"failed"}|{phase:"ready";rows:Row[]};

function local(){
  if(typeof window==="undefined"||!loopback.has(window.location.hostname))return false;
  try{
    const url=new URL(apiBase||window.location.origin,window.location.origin);
    return loopback.has(url.hostname)&&["http:","https:"].includes(url.protocol)&&!url.username&&!url.password;
  }catch{return false;}
}

function validRow(value:unknown):value is Row{
  if(!value||typeof value!=="object")return false;
  const r=value as Record<string,unknown>;
  return typeof r.tenant_id==="string"&&uuid.test(r.tenant_id)&&typeof r.professional_id==="string"&&uuid.test(r.professional_id)&&
    typeof r.business_name==="string"&&r.business_name.length>0&&r.business_name.length<=160&&
    typeof r.professional_name==="string"&&r.professional_name.length>0&&r.professional_name.length<=120&&
    typeof r.specialty==="string"&&r.specialty.length<=120&&typeof r.submitted_at==="string"&&
    Number.isFinite(Date.parse(r.submitted_at));
}

function Queue({sessionRef,onExpired}:{sessionRef:string;onExpired:(ref:string)=>void}){
  const [state,setState]=useState<Result>({phase:"loading"});
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void request<unknown>(apiBase,endpoint,{sessionRef,signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;
      if(!Array.isArray(data)||data.length>50||!data.every(validRow)||
        new Set(data.map(row=>row.professional_id)).size!==data.length){setState({phase:"failed"});return;}
      setState({phase:"ready",rows:data});
    }).catch((e:unknown)=>{
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired(sessionRef);
      else setState({phase:e instanceof ApiFailure&&[403,404].includes(e.status)?"denied":"failed"});
    });
    return ()=>controller.abort();
  },[onExpired,sessionRef,revision]);
  return <section className="sq-panel sq-form" aria-label="Synthetic professional requests">
    <button className="sq-outline" onClick={()=>{setState({phase:"loading"});setRevision(value=>value+1);}}
      disabled={state.phase==="loading"}>Refresh professional requests</button>
    {state.phase==="loading"&&<p role="status">Checking test requests.</p>}
    {state.phase==="denied"&&<p role="alert">No permission to view professional test requests.</p>}
    {state.phase==="failed"&&<p role="alert">Could not verify the professional test queue.</p>}
    {state.phase==="ready"&&(state.rows.length===0?<p role="status">No eligible test requests.</p>:<ul>
      {state.rows.map(row=><li key={row.professional_id}>
        <strong>{row.professional_name}</strong> · {row.specialty} · {row.business_name}
      </li>)}
    </ul>)}
  </section>;
}

export function ProfessionalReviewerWorkspace(){
  const allowed=useSyncExternalStore(noSubscription,local,()=>false);
  const {session,checking,unavailable,expireSession}=useSession();
  return <main id="wf-main" className={"sq-shell "+styles.workspace}>
    <header className={styles.heading}>
      <span>WINTERFELL · LOCAL TEST ONLY</span>
      <h1>Professional verification review</h1>
      <p>Read-only synthetic request queue. This cannot approve a request or issue a badge.</p>
    </header>
    {!allowed?<p role="status">This workspace is available only on the local test stack.</p>
    :checking?<p role="status">Checking your session.</p>
    :unavailable?<p role="alert">Could not check your session.</p>
    :!session?<p>Sign in as a test reviewer on the <Link href="/account">Account page</Link>.</p>
    :<Queue key={session.session_id} sessionRef={session.session_id} onExpired={expireSession}/>}
  </main>;
}
