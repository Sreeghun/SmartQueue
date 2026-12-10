"use client";

import {useEffect,useEffectEvent,useId,useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./private-business-media.module.css";

type Scope={tenant:string;sessionRef:string;onExpired:()=>void};
type Gallery={version:number;selected:{media_id:string;approval_current:boolean}[];approved_candidates:string[]};
const endpoint="/test-business-gallery";
const loopback=new Set(["localhost","127.0.0.1","[::1]"]);
const enabled=process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY==="true";
const limit=6;

function localGallery(){
  if(!enabled||typeof window==="undefined"||!loopback.has(window.location.hostname))return false;
  try{
    const url=new URL(apiBase||window.location.origin,window.location.origin);
    return ["http:","https:"].includes(url.protocol)&&loopback.has(url.hostname)&&!url.username&&!url.password;
  }catch{return false;}
}
const noSubscription=()=>()=>{};
type Props=Scope&{candidate:string|null;photoLabels:ReadonlyMap<string,string>;reviewBusy:boolean};

export function TestGalleryPublication(props:Props&{role:string}){
  const available=useSyncExternalStore(noSubscription,localGallery,()=>false);
  return available&&props.role==="owner"?<GalleryControls {...props}/>:null;
}

function GalleryControls({tenant,sessionRef,onExpired,candidate,photoLabels,reviewBusy}:Props){
  const title=useId();
  const [snapshot,setSnapshot]=useState<Gallery|null>(null);
  const [draft,setDraft]=useState<string[]>([]);
  const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const [read,setRead]=useState(0);
  const [unavailable,setUnavailable]=useState(false);
  const write=useRef<AbortController|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const reviewButton=useRef<HTMLButtonElement>(null);
  const cancelButton=useRef<HTMLButtonElement>(null);
  const resultRegion=useRef<HTMLParagraphElement>(null);
  const focusNext=useRef<"review"|"cancel"|"result"|null>(null);
  useLayoutEffect(()=>{
    const next=focusNext.current;
    if(!next)return;
    focusNext.current=null;
    const target=next==="review"?reviewButton.current:next==="cancel"?cancelButton.current:resultRegion.current;
    (target&&!target.matches(":disabled")?target:heading.current)?.focus();
  },[confirm,busy]);
  const expire=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    const ctrl=new AbortController();
    void request<Gallery>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(result=>{
      if(ctrl.signal.aborted)return;
      setSnapshot(result);setDraft(result.selected.map(row=>row.media_id));
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      if(e instanceof ApiFailure&&[403,404].includes(e.status)){
        setUnavailable(true);setError("Test gallery is disabled or unavailable for this owner.");
      }else setError("Could not load the test gallery. Refresh before making changes.");
    });
    return()=>ctrl.abort();
  },[tenant,sessionRef,read]);

  const eligible=new Set(snapshot?.approved_candidates);
  for(const row of snapshot?.selected??[])if(row.approval_current)eligible.add(row.media_id);
  const editable=Boolean(snapshot)&&!confirm&&!busy&&!reviewBusy;
  const dirty=Boolean(snapshot)&&JSON.stringify(snapshot?.selected.map(row=>row.media_id))!==JSON.stringify(draft);
  const valid=draft.every(id=>eligible.has(id));
  const label=(id:string)=>photoLabels.get(id)??"Gallery photo "+id.slice(0,8);

  function move(index:number,by:number){
    const other=index+by;
    if(!editable||other<0||other>=draft.length)return;
    const next=[...draft];
    [next[index],next[other]]=[next[other],next[index]];
    setDraft(next);setNote("");
  }
  function reload(){
    setSnapshot(null);setDraft([]);setConfirm(false);setError("");setNote("");setRead(value=>value+1);
  }
  async function save(){
    if(!snapshot||!dirty||!valid||!confirm||reviewBusy||write.current||!localGallery())return;
    const ctrl=new AbortController();write.current=ctrl;
    focusNext.current="result";setBusy(true);setError("");setNote("");
    try{
      const result=await request<Gallery>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal,method:"PUT",
        body:{expected_version:snapshot.version,media_ids:draft}});
      if(ctrl.signal.aborted)return;
      setSnapshot(result);setDraft(result.selected.map(row=>row.media_id));
      setNote(draft.length?"Test gallery updated. Only the local test endpoint is affected.":"Test gallery cleared. Private photos and approvals are unchanged.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      setSnapshot(null);setDraft([]);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      if(e instanceof ApiFailure&&e.status===403)setUnavailable(true);
      setNote("Test gallery changes were not confirmed.");
      setError(e instanceof ApiFailure&&e.status===409
        ?"Gallery or photo approval changed. Refresh before making another change."
        :"Gallery update could not be confirmed. Refresh before trying again.");
    }finally{
      if(write.current===ctrl)write.current=null;
      if(!ctrl.signal.aborted){setBusy(false);setConfirm(false);}
    }
  }

  return <section className={styles.review} aria-labelledby={title}>
    <h3 id={title} ref={heading} tabIndex={-1}>Test gallery publication</h3>
    <p>Local test only. Use synthetic images. Approving a private photo does not publish it.</p>
    {snapshot&&<>
      <p>{draft.length} of {limit} photos{dirty?" · Unsaved changes":""}</p>
      {draft.length>0&&<ol className={styles.galleryList} aria-label="Test gallery order">
        {draft.map((id,index)=><li key={id}>
          <strong>{label(id)}</strong>{!eligible.has(id)&&<span> · Approval no longer current; remove before saving.</span>}
          <div className={styles.actions}>
            <button type="button" className="sq-outline" disabled={!editable||index===0} aria-label={`Move gallery photo ${index+1} up`} onClick={()=>move(index,-1)}>Move up</button>
            <button type="button" className="sq-outline" disabled={!editable||index===draft.length-1} aria-label={`Move gallery photo ${index+1} down`} onClick={()=>move(index,1)}>Move down</button>
            <button type="button" className="sq-outline" disabled={!editable} aria-label={`Remove gallery photo ${index+1}`} onClick={()=>{setDraft(draft.filter(other=>other!==id));setNote("");}}>Remove</button>
          </div>
        </li>)}
      </ol>}
      <p>Open the review of a currently approved gallery photo to select it. If you just approved it, refresh gallery status first.</p>
      <div className={styles.actions}>
        <button type="button" className="sq-outline" disabled={!editable||!candidate||!eligible.has(candidate)||draft.includes(candidate)||draft.length>=limit}
          onClick={()=>{if(candidate&&editable&&eligible.has(candidate)&&!draft.includes(candidate)&&draft.length<limit){setDraft([...draft,candidate]);setNote("");}}}>Add reviewed photo</button>
        <button ref={reviewButton} type="button" className="sq-primary" disabled={!editable||!dirty||!valid}
          onClick={()=>{setNote("");focusNext.current="cancel";setConfirm(true);}}>Review test gallery changes</button>
      </div>
    </>}
    {!unavailable&&<button type="button" className="sq-outline" disabled={busy||confirm||reviewBusy} onClick={reload}>Refresh test gallery status</button>}
    {confirm&&<div className={styles.confirm} role="group" aria-label="Confirm test gallery changes">
      <p>{draft.length?`Publish this order of ${draft.length} approved synthetic photos at the anonymous local test endpoint?`:"Remove every photo from the local test gallery? Private photos and approvals stay unchanged."}</p>
      <div className={styles.actions}>
        <button ref={cancelButton} type="button" className="sq-outline" disabled={busy}
          onClick={()=>{focusNext.current="review";setConfirm(false);}}>Cancel confirmation</button>
        <button type="button" className="sq-primary" disabled={busy||!valid||reviewBusy} onClick={()=>void save()}>Confirm test gallery changes</button>
      </div>
    </div>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    <p role="status" ref={resultRegion} tabIndex={-1}
      className={note&&!error?"sq-positive":busy||note||(!snapshot&&!error)?undefined:"sr-only"}>
      {busy?"Saving test gallery changes.":note||(!snapshot&&!error?"Checking test gallery status.":"")}
    </p>
  </section>;
}
