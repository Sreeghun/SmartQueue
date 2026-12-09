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

const syntheticReference=/^TEST-[A-Z0-9]{8}$/;
type Evidence={registry_reference:string;submitted_at:string};
function validEvidence(data:Evidence|null):data is Evidence{
  return !!data&&syntheticReference.test(data.registry_reference)&&
    typeof data.registry_reference==="string"&&data.registry_reference.length===13&&
    typeof data.submitted_at==="string"&&Number.isFinite(Date.parse(data.submitted_at));
}

function OwnerResult({path,tenant,sessionRef,onExpired}:Omit<Scope,"professionals">&{path:string}){
  const [message,setMessage]=useState("");
  const [loading,setLoading]=useState(false);
  const read=useRef<AbortController|null>(null);
  useEffect(()=>()=>read.current?.abort(),[]);
  async function check(){
    if(!localTest()||read.current)return;
    const c=new AbortController();
    read.current=c;setMessage("");setLoading(true);
    try{
      const data=await request<{decision:string;reason:string;decided_at:string}|null>(apiBase,path,{
        tenant,sessionRef,signal:c.signal,
      });
      if(c.signal.aborted)return;
      if(data===null){setMessage("No private test decision has been recorded.");return;}
      if(!Number.isFinite(Date.parse(data?.decided_at))||
        !(data.decision==="approved"&&data.reason==="details_confirmed")&&
        !(data.decision==="rejected"&&["details_mismatch","insufficient_evidence"].includes(data.reason)))
        throw new Error("Invalid test decision");
      setMessage("Private test result: "+data.decision+". No public badge was issued.");
    }catch(e){
      if(c.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      else setMessage("Could not confirm the private test decision.");
    }finally{if(read.current===c){read.current=null;setLoading(false);}}
  }
  return <>
    <button type="button" className="sq-outline" disabled={loading} onClick={()=>void check()}>Check private test decision</button>
    {message&&<p role="status">{message}</p>}
  </>;
}

function EvidencePanel({path,tenant,sessionRef,onExpired}:Omit<Scope,"professionals">&{path:string}){
  const [receipt,setReceipt]=useState<Evidence|null>(null);
  const [reference,setReference]=useState("");
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [reload,setReload]=useState(0);
  const write=useRef<AbortController|null>(null);
  const expire=useEffectEvent(onExpired);
  useEffect(()=>{
    const controller=new AbortController();
    void request<Evidence|null>(apiBase,path,{tenant,sessionRef,signal:controller.signal}).then(result=>{
      if(controller.signal.aborted)return;
      if(result!==null&&!validEvidence(result))throw new Error("Invalid test receipt");
      setReceipt(result);setReady(true);
    }).catch((e:unknown)=>{
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)expire();
      setError("Could not read test evidence. Check the current request before submitting.");
    });
    return ()=>controller.abort();
  },[path,tenant,sessionRef,reload]);
  useEffect(()=>()=>write.current?.abort(),[]);
  const valid=reference.length===13&&syntheticReference.test(reference);
  async function submit(){
    if(!localTest()||!ready||receipt||!valid||write.current)return;
    const controller=new AbortController();
    write.current=controller;setBusy(true);
    try{
      const result=await request<Evidence>(apiBase,path,{
        tenant,sessionRef,signal:controller.signal,method:"POST",body:{registry_reference:reference},
      });
      if(controller.signal.aborted)return;
      if(!validEvidence(result)||result.registry_reference!==reference)throw new Error("Invalid test receipt");
      setReceipt(result);setReference("");
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      setReady(false);setError("Evidence not confirmed. Check the saved receipt before retrying.");
    }finally{if(write.current===controller){write.current=null;setBusy(false);}}
  }
  return <div aria-label="Synthetic evidence">
    {error&&<><p role="alert">{error}</p><button type="button" className="sq-outline" onClick={()=>{
      setError("");setReady(false);setReload(value=>value+1);
    }}>Check saved test evidence</button></>}
    {ready&&(receipt?<>
      <p role="status">Test reference {receipt.registry_reference} recorded privately. No verification badge was issued.</p>
      <OwnerResult path={path.replace(/-evidence$/,"-result")} tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
    </>:<>
      <label>Synthetic registry reference<input maxLength={13} value={reference} placeholder="TEST-DEMO0001"
        disabled={busy} onChange={event=>setReference(event.target.value)}/></label>
      <button type="button" className="sq-primary" disabled={!valid||busy} onClick={()=>void submit()}>
        {busy?"Recording test reference":"Record test reference"}
      </button>
    </>)}
  </div>;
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
    {status==="requested"&&<>
      <p role="status">Test request recorded. This is not a public verification.</p>
      <EvidencePanel path={"/professionals/"+encodeURIComponent(id)+"/test-verification-evidence"}
        tenant={tenant} sessionRef={sessionRef} onExpired={onExpired}/>
    </>}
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
    {active&&<RequestPanel key={JSON.stringify([scope.tenant,scope.sessionRef,active.id])} id={active.id} {...scope}/>}
  </section>;
}
