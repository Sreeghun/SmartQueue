"use client";

import {useEffect,useEffectEvent,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import type {Professional} from "../../lib/schedule-api";

const enabled=process.env.NODE_ENV==="development"&&
  process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION==="true";
const loopback=new Set(["localhost","127.0.0.1","[::1]"]);
const noSubscription=()=>()=>{};
type Status="not_requested"|"requested"|"details_changed";
type Scope={tenant:string;sessionRef:string;onExpired:()=>void;professionals:Professional[]};

function localTest(){
  if(!enabled||typeof window==="undefined"||!loopback.has(window.location.hostname))return false;
  try{
    const base=new URL(apiBase||window.location.origin,window.location.origin);
    return loopback.has(base.hostname)&&["http:","https:"].includes(base.protocol)&&!base.username&&!base.password;
  }catch{return false;}
}

function RequestPanel({id,tenant,sessionRef,onExpired}:Omit<Scope,"professionals">&{id:string}){
  const [status,setStatus]=useState<Status|null>(null);
  const [attested,setAttested]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const write=useRef<AbortController|null>(null);
  const expire=useEffectEvent(onExpired);
  const path="/professionals/"+encodeURIComponent(id)+"/test-verification-request";
  useEffect(()=>{
    const controller=new AbortController();
    void request<{status:Status}>(apiBase,path,{tenant,sessionRef,signal:controller.signal}).then(result=>{
      if(controller.signal.aborted)return;
      if(result?.status==="not_requested"||result?.status==="requested"||result?.status==="details_changed"){
        setStatus(result.status);
      }else setError("Could not confirm the test request status.");
    }).catch((e:unknown)=>{
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)expire();
      else setError("The local verification test is unavailable.");
    });
    return ()=>controller.abort();
  },[path,tenant,sessionRef,reload]);
  useEffect(()=>()=>write.current?.abort(),[]);
  async function submit(){
    if(!localTest()||!attested||status!=="not_requested"||write.current)return;
    const controller=new AbortController();
    write.current=controller;
    setBusy(true);setError("");
    try{
      const result=await request<{status:Status}>(apiBase,path,{
        tenant,sessionRef,signal:controller.signal,method:"POST",body:{attested:true},
      });
      if(controller.signal.aborted)return;
      if(result?.status!=="requested"&&result?.status!=="details_changed")throw new Error("Request was not confirmed.");
      setStatus(result.status);setAttested(false);
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setStatus(null);setError("Request not confirmed. Check status before retrying.");
    }finally{if(write.current===controller){write.current=null;setBusy(false);}}
  }
  return <>
    {error&&<><p role="alert">{error}</p><button type="button" className="sq-outline" onClick={()=>{
      setError("");setStatus(null);setAttested(false);setReload(value=>value+1);
    }}>Check test request status</button></>}
    {!status&&!error&&<p role="status">Checking test request status.</p>}
    {status==="requested"&&<p role="status">Test request recorded. This is not a public verification.</p>}
    {status==="details_changed"&&<p role="status">Details changed since the test request. The original receipt remains private.</p>}
    {status==="not_requested"&&<>
      <label className="sq-check"><input type="checkbox" checked={attested} disabled={busy}
        onChange={event=>setAttested(event.target.checked)}/>I attest these synthetic professional details are accurate.</label>
      <button type="button" className="sq-primary" disabled={!attested||busy} onClick={()=>void submit()}>
        {busy?"Recording test request":"Submit test request"}
      </button>
    </>}
  </>;
}

export function ProfessionalVerificationPanel({professionals,...scope}:Scope){
  const show=useSyncExternalStore(noSubscription,localTest,()=>false);
  const [selected,setSelected]=useState("");
  if(!show)return null;
  const active=professionals.find(professional=>professional.id===selected);
  return <section className="sq-panel sq-form" aria-label="Professional verification test">
    <h3>Professional verification test</h3>
    <p>Local test only. Use synthetic profiles. No documents, approval or public badge are created.</p>
    <label>Professional for test request<select value={active?.id??""} onChange={event=>setSelected(event.target.value)}>
      <option value="">Choose a professional</option>
      {professionals.map(professional=><option key={professional.id} value={professional.id}>{professional.name}</option>)}
    </select></label>
    {active&&<RequestPanel key={active.id} id={active.id} {...scope}/>}
  </section>;
}
