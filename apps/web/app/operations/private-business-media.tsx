"use client";

import {useEffect,useEffectEvent,useId,useLayoutEffect,useRef,useState,useSyncExternalStore} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import {boundedPng} from "../../lib/media-response";
import {TestCoverPublication} from "./test-cover-publication";
import {TestGalleryPublication} from "./test-gallery-publication";
import {TestMediaPurge} from "./test-media-purge";
import styles from "./private-business-media.module.css";

const endpoint="/business-media";
const maxUpload=2*1024*1024;
const reviewTimeoutMs=10_000;
const photoId=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
type Purpose="gallery"|"cover";
type Decision="approve"|"reject"|"revoke";
type Media={id:string;purpose:Purpose;content_type:"image/jpeg"|"image/png";byte_count:number;status:"receiving"|"quarantined"|"withdrawn";created_at:string};
type Review={id:string;processing:"queued"|"processing"|"ready"|"rejected"|"failed";review:"pending"|"approved"|"rejected"|"revoked";revision:0|1|2;reviewed_at:string|null};
type Props={tenant:string;sessionRef:string;role:string;onExpired:()=>void};
type WorkingProps=Omit<Props,"role">;
const labels={receiving:"Upload receiving",quarantined:"Quarantined",withdrawn:"Withdrawn",queued:"Waiting for scan",processing:"Scan in progress",ready:"Verified preview ready",rejected:"Rejected",failed:"Processing failed",pending:"Not reviewed",approved:"Approved privately",revoked:"Approval revoked"};
const actions={approve:"Approve privately",reject:"Reject photo",revoke:"Revoke approval"};
const confirmations={approve:"Record private approval of this verified preview? This does not publish the photo.",reject:"Reject this photo? Its private preview will no longer be available.",revoke:"Revoke this approval? Its private preview will no longer be available."};


const decisionStatus={approve:"approved",reject:"rejected",revoke:"revoked"} as const;

function readReview(value:unknown,id:string):Review|null{
  if(!value||typeof value!=="object")return null;
  const {id:returnedId,processing,review,revision,reviewed_at:at}=value as Record<string,unknown>;
  if(returnedId!==id||(processing!=="queued"&&processing!=="processing"&&processing!=="ready"&&
    processing!=="rejected"&&processing!=="failed"))return null;
  if(review==="pending")return revision===0&&at===null?{id,processing,review,revision,reviewed_at:null}:null;
  if(!((review==="approved"||review==="rejected")&&revision===1||review==="revoked"&&revision===2)||
    typeof at!=="string"||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(at)||
    !Number.isFinite(Date.parse(at)))return null;
  const day=at.slice(0,10);
  if(new Date(day).toISOString().slice(0,10)!==day)return null;
  return {id,processing,review,revision,reviewed_at:at};
}

function canWithdraw(){
  if(process.env.NODE_ENV!=="development"||process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_WITHDRAWAL!=="true"||
    typeof window==="undefined")return false;
  const loopback=new Set(["localhost","127.0.0.1","[::1]"]);
  try{
    const origin=new URL(apiBase||window.location.origin,window.location.origin);
    return loopback.has(window.location.hostname)&&loopback.has(origin.hostname)&&
      ["http:","https:"].includes(origin.protocol)&&!origin.username&&!origin.password;
  }catch{return false;}
}
const noSubscription=()=>()=>{};

function raw(path:string,{tenant,sessionRef}:WorkingProps,signal:AbortSignal,photo?:File){
  return fetch(`${apiBase.replace(/\/$/,"")}/api/v1${path}`,{
    method:photo?"POST":"GET",credentials:"include",cache:"no-store",redirect:"error",signal,body:photo,
    headers:{Accept:photo?"application/json":"image/png","X-Winterfell-Web":"1","X-Winterfell-Session":sessionRef,"X-Tenant-ID":tenant,...(photo?{"Content-Type":photo.type}:{})},
  }).then(response=>{
    if(!response.ok)throw new ApiFailure(response.status,"MEDIA_REQUEST_FAILED","Private business photo request failed.");
    return response;
  });
}


function failure(error:unknown,fallback:string){
  if(error instanceof ApiFailure){
    if(error.status===403)return "Only a business owner or manager can use private photos.";
    if(error.status===409)return "The photo state may have changed or the storage limit has been reached. Refresh before trying again.";
    if(error.status===413||error.status===415)return "Choose an intact JPEG or PNG up to 2 MiB.";
    if(error.status===429)return "Private photos are busy or rate limited. Try again later.";
    if(error.status===503)return "Private photo processing or storage is temporarily unavailable.";
  }
  return fallback;
}

export function PrivateBusinessMedia({tenant,sessionRef,role,onExpired}:Props){
  if(!tenant||!sessionRef||!["owner","manager"].includes(role))return null;
  return <PrivatePanel key={tenant+":"+sessionRef+":"+role} {...{tenant,sessionRef,onExpired,role}}/>;
}

function PrivatePanel(props:WorkingProps&{role:string}){
  const {tenant,sessionRef,onExpired}=props;
  const withdrawEnabled=useSyncExternalStore(noSubscription,canWithdraw,()=>false)&&props.role==="owner";
  const [coverRefresh,setCoverRefresh]=useState(0);
  const [galleryRefresh,setGalleryRefresh]=useState(0);
  const [photos,setPhotos]=useState<Media[]|null>(null);
  const [open,setOpen]=useState(false);
  const [reload,setReload]=useState(0);
  const [purpose,setPurpose]=useState<Purpose>("gallery");
  const [photo,setPhoto]=useState<File|null>(null);
  const [selected,setSelected]=useState<Media|null>(null);
  const [checkedReview,setCheckedReview]=useState<Review|null>(null);
  function select(row:Media|null){setCheckedReview(null);setSelected(row);}
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const input=useRef<HTMLInputElement|null>(null);
  const reviewTrigger=useRef<HTMLButtonElement|null>(null);
  const upload=useRef<AbortController|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>upload.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    void request<Media[]>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(rows=>{
      if(!ctrl.signal.aborted)setPhotos(rows.slice(0,20).filter(row=>photoId.test(row.id)));
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      setPhotos(null);setError(failure(e,"Could not load the private photo list."));
    });
    return()=>ctrl.abort();
  },[open,reload,tenant,sessionRef]);

  function clearInput(){if(input.current)input.current.value="";setPhoto(null);}
  async function submit(){
    if(upload.current||!photo||!photos||photos.length>=20)return;
    const ctrl=new AbortController();
    upload.current=ctrl;setBusy(true);setError("");setNotice("");select(null);
    try{
      const response=await raw(endpoint+"?purpose="+purpose,props,ctrl.signal,photo);
      const row=await response.json() as Media;
      if(ctrl.signal.aborted)return;
      if(!photoId.test(row.id)||row.status!=="quarantined")throw new Error("Unknown intake result");
      setPhotos(old=>old?[row,...old].slice(0,20):[row]);
      clearInput();setNotice("Photo quarantined. This upload does not publish it.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      clearInput();setPhotos(null);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(failure(e,"Upload could not be confirmed. Refresh the list before uploading again."));
    }finally{
      if(upload.current===ctrl)upload.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }


  async function withdraw(row:Media){
    if(!withdrawEnabled||upload.current||row.status!=="quarantined")return;
    if(!window.confirm("Withdraw this photo from review and any test cover? The files stay in private storage."))return;
    const ctrl=new AbortController();
    upload.current=ctrl;setBusy(true);setError("");setNotice("");select(null);
    try{
      const item=await request<Media>(apiBase,endpoint+"/"+row.id+"/withdraw",{
        tenant,sessionRef,signal:ctrl.signal,method:"POST",body:{confirmed:true},
      });
      if(ctrl.signal.aborted)return;
      if(item.id!==row.id||item.status!=="withdrawn")throw new Error("Unknown withdrawal result");
      setPhotos(old=>old?.map(other=>other.id===item.id?item:other)??null);
      setCoverRefresh(n=>n+1);
      setNotice("Photo withdrawn. It can no longer be previewed or served; the files stay private.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setPhotos(null);setCoverRefresh(n=>n+1);
      setError("Withdrawal couldn’t be confirmed. Refresh the photo list.");
    }finally{
      if(upload.current===ctrl)upload.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }

  return <details className="sq-panel wf-config-card" onToggle={e=>{
    const next=e.currentTarget.open;setOpen(next);
    if(!next){upload.current?.abort();setPhotos(null);select(null);setBusy(false);clearInput();setError("");setNotice("");}
  }}>
    <summary>Private business photos</summary>
    {open&&<>
      <p>Upload for security scanning and private staff review. Private approval never publishes a photo.</p>
      <form className="sq-form" onSubmit={e=>{e.preventDefault();void submit();}}>
        <label>Photo purpose<select value={purpose} onChange={e=>setPurpose(e.target.value as Purpose)} disabled={busy}>
          <option value="gallery">Gallery photo</option><option value="cover">Cover photo</option>
        </select></label>
        <label>Choose JPEG or PNG (up to 2 MiB)<input ref={input} type="file" accept="image/jpeg,image/png" disabled={busy} onChange={e=>{
          setError("");setNotice("");
          const file=e.target.files?.[0];
          if(!file){setPhoto(null);return;}
          if(!["image/png","image/jpeg"].includes(file.type)||file.size<1||file.size>maxUpload){setError("Choose an intact JPEG or PNG up to 2 MiB.");clearInput();}
          else setPhoto(file);
        }}/></label>
        <button type="submit" className="sq-primary" disabled={!photo||!photos||photos.length>=20||busy}>{busy?"Uploading…":"Upload to private quarantine"}</button>
      </form>
      <div className={styles.list}>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>{select(null);setError("");setNotice("");setPhotos(null);setReload(n=>n+1);}}>Refresh photo list</button>
        {!photos&&!error&&<p role="status">Loading private photo list.</p>}
        {photos?.length===0&&<p>No private photos uploaded.</p>}
        {photos&&photos.length>0&&<ul aria-label="Private photo records">
          {photos.map((row,index)=><li key={row.id}>
            <span><strong>{row.purpose==="cover"?"Cover photo":"Gallery photo"}</strong><br/>
            {labels[row.status]} · {Math.ceil(row.byte_count/1024)} KiB · <time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time></span>
            <button type="button" className="sq-outline" disabled={busy||row.status!=="quarantined"} aria-pressed={selected?.id===row.id}
              aria-label={`Review ${row.purpose} photo ${index+1}`} onClick={event=>{reviewTrigger.current=event.currentTarget;select(selected?.id===row.id?null:row);}}>Review status</button>

            {withdrawEnabled&&row.status==="quarantined"&&<button type="button" className="sq-outline" disabled={busy}
              aria-label={`Withdraw ${row.purpose} photo ${index+1}`} onClick={()=>void withdraw(row)}>Withdraw photo</button>}
            {row.status==="withdrawn"&&<TestMediaPurge id={row.id} {...props}/>}
          </li>)}
        </ul>}
      </div>
      {selected&&<PhotoReview key={selected.id} id={selected.id} {...props} onClose={()=>{reviewTrigger.current?.focus();select(null);}} onChecked={setCheckedReview} onRevoked={()=>{if(selected.purpose==="gallery")setGalleryRefresh(n=>n+1);}}/>}
      <TestCoverPublication key={coverRefresh} {...props} candidate={selected?.purpose==="cover"&&checkedReview?.id===selected.id&&checkedReview.processing==="ready"&&checkedReview.review==="approved"&&checkedReview.revision===1?{id:selected.id,revision:1}:null}/>
      <TestGalleryPublication key={coverRefresh+":"+galleryRefresh} {...props} reviewBusy={busy}
        photoLabels={new Map(photos?.map((row,index)=>[row.id,`Gallery photo ${index+1}`]))}
        candidate={selected?.purpose==="gallery"&&checkedReview?.id===selected.id&&checkedReview.processing==="ready"&&checkedReview.review==="approved"&&checkedReview.revision===1?selected.id:null}/>
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {notice&&<p role="status" className="sq-positive">{notice}</p>}
    </>}
  </details>;
}

function PhotoReview({id,onClose,onChecked,onRevoked,...props}:WorkingProps&{id:string;onClose:()=>void;onChecked:(row:Review|null)=>void;onRevoked:()=>void}){
  const {tenant,sessionRef,onExpired}=props;
  const title=useId();
  const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{heading.current?.focus();},[]);
  const root=endpoint+"/"+id;
  const [review,setReview]=useState<Review|null>(null);
  const [reload,setReload]=useState(0);
  const [preview,setPreview]=useState("");
  const [seen,setSeen]=useState(false);
  const [confirm,setConfirm]=useState<Decision|null>(null);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const previewRef=useRef<{url:string;token:string}|null>(null);
  const actionRef=useRef<AbortController|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>{actionRef.current?.abort();if(previewRef.current)URL.revokeObjectURL(previewRef.current.url);},[]);
  useEffect(()=>{
    const ctrl=new AbortController();
    const timer=window.setTimeout(()=>{
      ctrl.abort();
      setReview(null);onChecked(null);
      setError("The scan status check timed out. Check again before reviewing this photo.");
    },reviewTimeoutMs);
    void request<unknown>(apiBase,root+"/review",{tenant,sessionRef,signal:ctrl.signal}).then(value=>{
      if(ctrl.signal.aborted)return;
      const row=readReview(value,id);
      if(!row)throw new Error("Invalid private review receipt");
      setReview(row);onChecked(row);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      setError(e instanceof ApiFailure&&e.status===404?"Private photo review is disabled or this photo is unavailable.":failure(e,"Could not load scan status."));
    }).finally(()=>window.clearTimeout(timer));
    return()=>{window.clearTimeout(timer);ctrl.abort();};
  },[tenant,sessionRef,id,root,reload,onChecked]);

  function discard(){
    if(previewRef.current)URL.revokeObjectURL(previewRef.current.url);
    previewRef.current=null;setPreview("");setSeen(false);setConfirm(null);
  }
  async function inspect(){
    if(actionRef.current||review?.processing!=="ready"||!["pending","approved"].includes(review.review))return;
    const ctrl=new AbortController();
    actionRef.current=ctrl;discard();setBusy(true);setError("");setNote("");
    try{
      const response=await raw(root+"/preview",props,ctrl.signal);
      const token=response.headers.get("X-Media-Preview-Token");
      const blob=await boundedPng(response);
      if(ctrl.signal.aborted)return;
      if(!token||!/^([a-f0-9]{64})$/.test(token))throw new Error("Missing preview authorization");
      const url=URL.createObjectURL(blob);
      previewRef.current={url,token};setPreview(url);
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(failure(e,"Could not open the verified private preview."));
    }finally{
      if(actionRef.current===ctrl)actionRef.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }

  async function decide(){
    if(actionRef.current||!review||!confirm||
      (confirm==="revoke"?review.review!=="approved":review.review!=="pending"||review.processing!=="ready")||
      (confirm==="approve"&&(!seen||!previewRef.current)))return;
    const ctrl=new AbortController();
    actionRef.current=ctrl;setBusy(true);setNote("");setError("");
    try{
      const value=await request<unknown>(apiBase,root+"/review",{tenant,sessionRef,signal:ctrl.signal,method:"POST",body:{
        decision:confirm,expected_revision:review.revision,...(confirm==="approve"&&previewRef.current?{preview_token:previewRef.current.token}:{}),
      }});
      if(ctrl.signal.aborted)return;
      const row=readReview(value,id);
      if(!row||row.review!==decisionStatus[confirm]||row.revision!==review.revision+1||
        (confirm!=="revoke"&&row.processing!=="ready"))throw new Error("Unconfirmed private review decision");
      discard();setReview(row);onChecked(row);if(confirm==="revoke")onRevoked();setNote(labels[row.review]+". This review does not publish the photo.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      discard();setReview(null);onChecked(null);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(failure(e,"Review could not be confirmed. Refresh scan status before trying again."));
    }finally{
      if(actionRef.current===ctrl)actionRef.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }

  const checking=!review&&!error;
  return <section className={styles.review} aria-labelledby={title}>
    <div className={styles.actions}>
      <h3 id={title} ref={heading} tabIndex={-1}>Private scan and review</h3>
      <button type="button" className="sq-outline" onClick={onClose}>Close review</button>
    </div>
    <button type="button" className="sq-outline" aria-disabled={busy||checking} onClick={()=>{if(busy||checking)return;discard();setError("");setNote("");setReview(null);onChecked(null);setReload(n=>n+1);}}>Refresh scan status</button>
    {checking&&<p role="status">Loading scan status.</p>}
    {review&&<>
      <p>{labels[review.processing]} · {labels[review.review]}</p>
      {review.processing==="ready"&&["pending","approved"].includes(review.review)&&
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>{if(preview)discard();else void inspect();}}>{preview?"Hide verified preview":"Open verified preview"}</button>}
      {preview&&<figure className={styles.figure}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private browser-local Blob URL must never reach the Next image server */}
        <img src={preview} alt="Verified, sanitized business photo" onLoad={()=>setSeen(true)} onError={()=>{discard();setError("The verified PNG could not be displayed.");}}/>
        <figcaption>Private sanitized preview</figcaption>
      </figure>}
      <div className={styles.actions}>
        {review.processing==="ready"&&review.review==="pending"&&<>
          <button type="button" className="sq-outline" disabled={busy||!seen||confirm!==null} onClick={()=>setConfirm("approve")}>{actions.approve}</button>
          <button type="button" className="sq-outline" disabled={busy||confirm!==null} onClick={()=>setConfirm("reject")}>{actions.reject}</button>
        </>}
        {review.review==="approved"&&<button type="button" className="sq-outline" disabled={busy||confirm!==null} onClick={()=>setConfirm("revoke")}>{actions.revoke}</button>}
      </div>
      {confirm&&<div className={styles.confirm} role="group" aria-label="Confirm private photo decision">
        <p>{confirmations[confirm]}</p>
        <div className={styles.actions}>
          <button type="button" className="sq-primary" disabled={busy} onClick={()=>void decide()}>Confirm: {actions[confirm]}</button>
          <button type="button" className="sq-outline" disabled={busy} onClick={()=>setConfirm(null)}>Keep current status</button>
        </div>
      </div>}
    </>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {note&&<p role="status" className="sq-positive">{note}</p>}
  </section>;
}
