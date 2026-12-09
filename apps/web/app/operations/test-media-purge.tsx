"use client";

import {useEffect,useEffectEvent,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./private-business-media.module.css";

type Scope={tenant:string;sessionRef:string;onExpired:()=>void};
type Status={status:"ready"|"pending"|"complete";completed_at:string|null};
const configured=process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE==="true";
const loopback=new Set(["127.0.0.1","localhost","[::1]"]);
const noSubscription=()=>()=>{};
function local(){
  if(!configured||typeof window==="undefined"||!loopback.has(window.location.hostname))return false;
  try{
    const url=new URL(apiBase||window.location.origin,window.location.origin);
    return ["http:","https:"].includes(url.protocol)&&loopback.has(url.hostname)&&!url.username&&!url.password;
  }catch{return false;}
}

export function TestMediaPurge(props:Scope&{id:string;role:string}){
  const enabled=useSyncExternalStore(noSubscription,local,()=>false);
  return enabled&&props.role==="owner"?<PurgePanel key={props.id} {...props}/>:null;
}

function PurgePanel({id,tenant,sessionRef,onExpired}:Scope&{id:string}){
  const endpoint="/business-media/"+id+"/test-purge";
  const [status,setStatus]=useState<Status|null>(null);
  const [open,setOpen]=useState(false);
  const [confirmation,setConfirmation]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [disabled,setDisabled]=useState(false);
  const ref=useRef<AbortController|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>ref.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    void request<Status>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(value=>{
      if(!ctrl.signal.aborted)setStatus(value);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      if(e instanceof ApiFailure&&[403,404].includes(e.status)){
        setDisabled(true);setError("Test file deletion is disabled on this stack.");
      }else setError("Deletion status could not be checked. Refresh to try again.");
    });
    return()=>ctrl.abort();
  },[open,attempt,endpoint,tenant,sessionRef]);

  function refresh(){
    setStatus(null);setError("");setConfirmation(false);setAttempt(n=>n+1);
  }
  async function purge(){
    if(!confirmation||!status||status.status==="complete"||ref.current||!local())return;
    const ctrl=new AbortController();ref.current=ctrl;
    setBusy(true);setError("");
    try{
      const result=await request<{media_id:string;completed_at:string}>(apiBase,endpoint,
        {tenant,sessionRef,signal:ctrl.signal,method:"POST",body:{confirmed:true}});
      if(ctrl.signal.aborted)return;
      if(result.media_id!==id||!Number.isFinite(Date.parse(result.completed_at)))throw new Error("Invalid deletion receipt.");
      setStatus({status:"complete",completed_at:result.completed_at});
    }catch(e){
      if(ctrl.signal.aborted)return;
      setStatus(null);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError("File deletion could not be confirmed. Refresh status before retrying.");
    }finally{
      if(ref.current===ctrl)ref.current=null;
      if(!ctrl.signal.aborted){setBusy(false);setConfirmation(false);}
    }
  }
  return <details onToggle={event=>{
    const pane=event.currentTarget;
    if(!pane.open&&busy){pane.open=true;return;}
    setOpen(pane.open);
    if(!pane.open){setStatus(null);setConfirmation(false);setError("");setDisabled(false);}
  }}>
    <summary>Test file deletion</summary>
    {open&&<section aria-label="Delete withdrawn test photo files">
      <p>Local test only. This permanently removes the original and any processed copy, but keeps review and audit records.</p>
      {!status&&!error&&<p role="status">Checking deletion status.</p>}
      {status?.status==="complete"&&<p role="status">Test photo files deleted. Audit history retained.</p>}
      {status?.status==="pending"&&<p role="status">An earlier deletion did not finish. You can safely retry.</p>}
      <div className={styles.actions}>
        {!disabled&&<button type="button" className="sq-outline" disabled={busy||confirmation} onClick={refresh}>Refresh deletion status</button>}
        {status&&status.status!=="complete"&&!confirmation&&<button type="button" className="sq-outline" disabled={busy}
          onClick={()=>setConfirmation(true)}>{status.status==="pending"?"Review test deletion retry":"Review test file deletion"}</button>}
      </div>
      {confirmation&&<div className={styles.confirm} role="group" aria-label="Confirm permanent test file deletion">
        <p>This cannot be undone. Delete the test photo files from private storage?</p>
        <div className={styles.actions}>
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>void purge()}>Confirm test file deletion</button>
          <button type="button" className="sq-outline" disabled={busy} onClick={()=>setConfirmation(false)}>Cancel deletion</button>
        </div>
      </div>}
      {error&&<p role="alert" className="sq-error">{error}</p>}
    </section>}
  </details>;
}
