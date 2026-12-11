"use client";

import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";

type Profile={id:string;name:string};
const endpoint="/account/dependents";

const readError="Could not load dependent profiles.";
const readTimeout=10_000;
const writeUncertain="The change was not confirmed. Check the current profiles before trying again.";
const timeoutMessage="The dependent profile check took too long. Retry to check again.";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isProfile(value:unknown):value is Profile {
  return typeof value==="object" && value!==null &&
    "id" in value && typeof value.id==="string" && uuid.test(value.id) &&
    "name" in value && typeof value.name==="string" && value.name.trim()!=="" &&
    Array.from(value.name).length<=80 && !/[\p{C}\p{Z}]/u.test(value.name.replaceAll(" ",""));
}

export function DependentProfiles({sessionRef,onExpired}:{sessionRef:string;onExpired:()=>void}){
  const [profiles,setProfiles]=useState<Profile[]|null>(null);
  const [name,setName]=useState("");
  const [authority,setAuthority]=useState(false);
  const [review,setReview]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [retryVisible,setRetryVisible]=useState(false);
  const reviewList=useRef(false);
  const moveToRetry=useRef(false);
  const retry=useRef<HTMLButtonElement>(null);
  const summary=useRef<HTMLElement>(null);
  const keep=useRef<HTMLButtonElement>(null);
  const confirm=useRef<HTMLButtonElement>(null);
  const status=useRef<HTMLParagraphElement>(null);
  const focusStatus=useRef(false);
  const archiveButtons=useRef(new Map<string,HTMLButtonElement>());
  const reviewFocus=useRef<{id:string;next:"keep"|"archive"}|null>(null);
  const operation=useRef<AbortController|null>(null);

  useEffect(()=>()=>operation.current?.abort(),[]);
  useLayoutEffect(()=>{
    const move=reviewFocus.current;
    reviewFocus.current=null;
    if(!move||document.activeElement!==document.body)return;
    if(move.next==="keep"&&review===move.id)keep.current?.focus();
    if(move.next==="archive"&&review===null)archiveButtons.current.get(move.id)?.focus();
  },[review]);

  useLayoutEffect(()=>{
    if(!focusStatus.current)return;
    focusStatus.current=false;
    if(document.activeElement===document.body)status.current?.focus();
  },[notice]);

  useLayoutEffect(()=>{
    if(retryVisible&&moveToRetry.current){
      moveToRetry.current=false;
      if(document.activeElement===document.body)retry.current?.focus();
    }
  },[retryVisible]);

  async function bounded<T>(signal:AbortSignal,message:string,task:(signal:AbortSignal)=>Promise<T>){
    const read=new AbortController();
    const abortRead=()=>read.abort();
    let timedOut=false;
    signal.addEventListener("abort",abortRead,{once:true});
    if(signal.aborted)read.abort();
    const timer=window.setTimeout(()=>{timedOut=true;read.abort();},readTimeout);
    try{
      const result=await task(read.signal);
      if(read.signal.aborted)throw new Error(message);
      return result;
    }catch(cause){
      if(timedOut)throw new Error(message);
      throw cause;
    }finally{
      window.clearTimeout(timer);
      signal.removeEventListener("abort",abortRead);
    }
  }

  async function load(signal:AbortSignal){
    const result=await bounded(signal,timeoutMessage,read=>
      request<{items?:unknown}|null>(apiBase,endpoint,{sessionRef,signal:read}));
    const items=result?.items;
    if(!Array.isArray(items)||items.length>10||!items.every(isProfile)||
      new Set(items.map(profile=>profile.id.toLowerCase())).size!==items.length)throw new Error(readError);
    if(retry.current && document.activeElement===retry.current)summary.current?.focus();
    setRetryVisible(false);
    setProfiles(items);
    if(reviewList.current){
      reviewList.current=false;
      setNotice("Current profiles checked. Review the list before making another change.");
    }
  }

  async function run(task:(signal:AbortSignal)=>Promise<void>,write=false){
    if(operation.current)return;
    const controller=new AbortController();
    const {signal}=controller;
    operation.current=controller;
    const keyboardAction=write && document.activeElement instanceof HTMLElement &&
      document.activeElement.closest("#dependents")!==null;
    setBusy(true);setError("");setNotice("");
    try{await task(signal);}
    catch(cause){
      if(signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired();return;}
      const uncertain=!(cause instanceof ApiFailure)||cause.status>=500||cause.status===408;
      if(write&&uncertain){
        setProfiles(null);
        setReview(null);
        setAuthority(false);
        setName("");
        reviewList.current=true;
        moveToRetry.current=keyboardAction;
        setRetryVisible(true);
        setError(writeUncertain);
      }else if(!write){
        setProfiles(null);setReview(null);setRetryVisible(true);setError(cause instanceof Error&&cause.message===timeoutMessage?timeoutMessage:readError);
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
      const added=await bounded(signal,writeUncertain,write=>request<Profile>(apiBase,endpoint,{
        method:"POST",sessionRef,signal:write,body:{name:cleaned,confirm_authority:true},
      }));
      if(signal.aborted)return;
      if(!isProfile(added)||added.name!==cleaned||profiles.some(profile=>profile.id.toLowerCase()===added.id.toLowerCase()))throw new Error(readError);
      setProfiles([...profiles,added]);
      setName("");setAuthority(false);setReview(null);setNotice("Dependent profile added.");
    },true);
  }

  function archive(profile:Profile){
    if(review!==profile.id)return;
    void run(async signal=>{
      const receipt=await bounded(signal,writeUncertain,write=>request<unknown>(apiBase,endpoint+"/"+encodeURIComponent(profile.id),{
        method:"DELETE",sessionRef,signal:write,
      }));
      if(receipt!==undefined)throw new Error(writeUncertain);
      if(signal.aborted)return;
      focusStatus.current=confirm.current!==null&&document.activeElement===confirm.current;
      setProfiles(old=>old?.filter(item=>item.id!==profile.id)??null);
      setReview(null);setNotice("Profile archived. Existing appointments were not changed.");
    },true);
  }

  return <details id="dependents" className="sq-panel wf-config-card" onToggle={event=>{
    if(event.currentTarget.open){
      void run(load);
    }else{
      operation.current?.abort();
      operation.current=null;
      reviewFocus.current=null;
      focusStatus.current=false;
      reviewList.current=false;
      moveToRetry.current=false;
      setProfiles(null);setName("");setAuthority(false);setReview(null);
      setBusy(false);setRetryVisible(false);setError("");setNotice("");
    }
  }}>
    <summary ref={summary}>Dependent profiles</summary>
    <p>Add someone you are authorized to book for. Profiles are private to your account.</p>
    <p>Use a name only. Do not enter contact details, dates of birth or medical information.</p>
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p ref={status} tabIndex={-1} role="status" className="sq-positive">{notice}</p>}
    {profiles===null?<>
      {busy&&<p role="status">Loading dependent profiles.</p>}
      {retryVisible&&<button ref={retry} type="button" className="sq-outline" aria-disabled={busy}
        onClick={()=>void run(load)}>Retry dependent profiles</button>}
    </>:<>
      {!profiles.length?<p>No active dependent profiles.</p>:<div className="sq-list">
        {profiles.map(profile=><article key={profile.id}><div><strong>{profile.name}</strong>
          {review===profile.id&&<p>Archive this profile? You cannot select it for new appointments. Existing appointments stay booked.</p>}
        </div><div className="sq-actions">{review===profile.id?<>
          <button type="button" className="sq-outline" ref={keep} disabled={busy} onClick={event=>{
            if(document.activeElement===event.currentTarget)reviewFocus.current={id:profile.id,next:"archive"};
            setReview(null);
          }}>Keep profile</button>
          <button ref={confirm} type="button" className="sq-primary" aria-disabled={busy} onClick={()=>archive(profile)}>Confirm archive</button>
        </>:<button type="button" className="sq-outline" disabled={busy} aria-label={"Archive "+profile.name}
          ref={node=>{if(node)archiveButtons.current.set(profile.id,node);else archiveButtons.current.delete(profile.id);}}
          onClick={event=>{
            if(document.activeElement===event.currentTarget)reviewFocus.current={id:profile.id,next:"keep"};
            setReview(profile.id);
          }}>Archive</button>}</div></article>)}
      </div>}
      <form className="sq-form" onSubmit={event=>{event.preventDefault();create();}}>
        <label>Dependent name<input autoComplete="off" required maxLength={80} value={name} disabled={busy} onChange={event=>setName(event.target.value)}/></label>
        <label className="sq-check"><input type="checkbox" checked={authority} disabled={busy} required onChange={event=>setAuthority(event.target.checked)}/> I confirm I have permission to book appointments for this person.</label>
        <button type="submit" className="sq-primary" disabled={busy||!authority||!name.trim()}>Add dependent</button>
      </form>
    </>}
  </details>;
}
