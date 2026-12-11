import {useCallback,useEffect,useRef,useState,type FormEvent} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./account.module.css";
import {PreparationSnapshot} from "./preparation-snapshot";

const showPreparation=process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_ONBOARDING_DRAFT_TEST==="true";

type Draft={name:string;slug:string;category:string;timezone:string};
type Entry=Draft&{id:string;role:string;status:"pending"|"active"|"suspended"};
type Lookup={items:Entry[];cursor:string|null};
const maxApplicationPages=5;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isRecord=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
function string(value:unknown,max:number):value is string{
  return typeof value==="string"&&value.trim().length>0&&value.length<=max;
}
function entry(value:unknown):Entry|null{
  if(!isRecord(value))return null;
  const {id,name,slug,category,timezone,role,status}=value;
  if(typeof id!=="string"||!uuid.test(id)||!string(name,160)||!string(slug,100)||!string(category,80)
    ||!string(timezone,128)||!string(role,30)||!(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).test(slug)
    ||(status!=="pending"&&status!=="active"&&status!=="suspended"))return null;
  return {id,name,slug,category,timezone,role,status};
}
function read(value:unknown):Lookup|null{
  if(!isRecord(value)||!Array.isArray(value.items)||value.items.length>100||
    (value.next_cursor!==null&&(!string(value.next_cursor,64))))return null;
  const items:Entry[]=[];
  const keys=new Set<string>();
  const ids=new Set<string>();
  for(const raw of value.items as unknown[]){
    const item=entry(raw);
    if(!item||keys.has(item.slug)||ids.has(item.id.toLowerCase()))return null;
    keys.add(item.slug);ids.add(item.id.toLowerCase());items.push(item);
  }
  return {items,cursor:value.next_cursor as string|null};
}
async function readApplications(sessionRef:string,signal:AbortSignal):Promise<Entry[]>{
  const entries:Entry[]=[];
  const seenIds=new Set<string>(),seenSlugs=new Set<string>(),seenCursors=new Set<string>();
  let cursor:string|null=null;
  for(let index=0;index<maxApplicationPages;index++){
    const params=new URLSearchParams({limit:"100"});
    if(cursor!==null)params.set("cursor",cursor);
    const page=read(await request<unknown>(apiBase,"/tenants?"+params,{sessionRef,signal}));
    if(!page)break;
    for(const item of page.items){
      const id=item.id.toLowerCase();
      if(seenIds.has(id)||seenSlugs.has(item.slug))throw new Error("Duplicate membership.");
      seenIds.add(id);seenSlugs.add(item.slug);entries.push(item);
    }
    cursor=page.cursor;
    if(cursor===null)return entries;
    if(!page.items.length||seenCursors.has(cursor))break;
    seenCursors.add(cursor);
  }
  throw new Error("The membership list could not be verified in full.");
}
function matches(item:Entry,draft:Draft){
  return item.role==="owner"&&item.slug===draft.slug&&item.name===draft.name&&
    item.timezone===draft.timezone&&item.category===draft.category;
}

export function BusinessApplication({sessionRef,onExpired}:{sessionRef:string;onExpired:(ref:string)=>void}){
  const [items,setItems]=useState<Entry[]|null>(null);
  const [listError,setListError]=useState(false);
  const [busy,setBusy]=useState<"listing"|"submitting"|null>(null);
  const [uncertain,setUncertain]=useState<Draft|null>(null);
  const [canReturn,setCanReturn]=useState(false);
  const [newApplication,setNewApplication]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const pendingHeading=useRef<HTMLHeadingElement>(null);
  const focusPending=useRef(false);
  const focusDraft=useRef(false);
  const form=useRef<HTMLFormElement>(null);
  const refresh=useRef<HTMLButtonElement>(null);
  const verification=useRef<HTMLButtonElement>(null);
  const submit=useRef<HTMLButtonElement>(null);
  const takeFocus=useRef(false);
  const run=useCallback(async <T,>(kind:"listing"|"submitting",fn:(signal:AbortSignal)=>Promise<T>):Promise<T|undefined>=>{
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setBusy(kind);
    const timer=window.setTimeout(()=>controller.abort(),12000);
    try{
      const result=await fn(controller.signal);
      return active.current===controller?result:undefined;
    }catch(e){
      if(active.current!==controller)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired(sessionRef);return;}
      throw e;
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller){active.current=null;setBusy(null);}
    }
  },[onExpired,sessionRef]);
  const reload=useCallback(async(draft?:Draft)=>{
    if(active.current)return;
    if(draft){setCanReturn(false);setError("");}
    try{
      const result=await run("listing",signal=>readApplications(sessionRef,signal));
      if(!result)return;
      const pending=result.filter(item=>item.role==="owner"&&item.status==="pending");
      if(!draft&&document.activeElement===refresh.current){
        if(pending.length)focusPending.current=true;
        else heading.current?.focus();
      }
      setListError(false);
      setItems(pending);
      if(!draft)return;
      const item=result.find(row=>matches(row,draft));
      if(item){
        if(document.activeElement===verification.current){
          if(item.status==="pending")focusPending.current=true;
          else submit.current?.focus();
        }
        if(item.status==="pending")setNewApplication(false);
        setUncertain(null);form.current?.reset();
        setNotice(item.status==="pending"?"Application found. It is pending verification.":"Business application found. Check its current status in your account.");
      }else if(result.some(row=>row.slug===draft.slug)){
        setError("This submission could not be confirmed. Check again before trying to submit it.");
      }else{
        setCanReturn(true);
        setError("No matching application was found in this check. You can check again or return to the same draft.");
      }
    }catch{
      setItems(null);setListError(true);
      if(draft)setError("The application could not be checked. No new application was sent.");
    }
  },[run,sessionRef]);
  useEffect(()=>{
    const timer=window.setTimeout(()=>void reload(),0);
    return()=>{window.clearTimeout(timer);active.current?.abort();active.current=null;};
  },[reload]);
  useEffect(()=>{
    if(takeFocus.current&&uncertain){takeFocus.current=false;verification.current?.focus();}
  },[uncertain]);

  useEffect(()=>{
    if(window.location.hash==="#business-application")heading.current?.focus();
  },[]);
  useEffect(()=>{
    if(focusPending.current&&pendingHeading.current){
      focusPending.current=false;pendingHeading.current.focus();
    }
    if(focusDraft.current&&newApplication&&form.current){
      focusDraft.current=false;form.current.querySelector("input")?.focus();
    }
  },[items,newApplication]);

  const hasPending=Boolean(items?.length);
  const showForm=!!uncertain||(items!==null&&(!hasPending||newApplication));
  async function send(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(active.current||uncertain||!showForm)return;
    const fields=new FormData(event.currentTarget);
    const draft:Draft={name:String(fields.get("name")??"").trim(),slug:String(fields.get("slug")??""),
      category:String(fields.get("category")??""),timezone:String(fields.get("timezone")??"")};
    if(!draft.name){setError("Enter a business name.");return;}
    setError("");setNotice("");
    try{
      const result=await run("submitting",async signal=>{
        const item=entry(await request<unknown>(apiBase,"/business-applications",{method:"POST",sessionRef,body:draft,signal}));
        if(!item||item.status!=="pending"||!matches(item,draft))throw new Error("Unverified application response.");
        return item;
      });
      if(!result)return;
      if(document.activeElement===submit.current||form.current?.contains(document.activeElement))focusPending.current=true;
      setNewApplication(false);
      form.current?.reset();
      setItems(previous=>[...(previous??[]).filter(item=>item.id!==result.id),result]);
      setNotice("Application submitted for verification. No payment was taken and your workspace is not active.");
      void reload();
    }catch(e){
      if(e instanceof ApiFailure&&[400,403,409,422,429].includes(e.status)){
        setError(e.message);return;
      }
      takeFocus.current=document.activeElement===submit.current||
        (document.activeElement!==null&&Boolean(form.current?.contains(document.activeElement)));
      setUncertain(draft);
      setError("The submission result could not be confirmed. Check for the application before trying again.");
    }
  }

  return <section id="business-application" aria-labelledby="business-application-title" className="sq-panel">
    <h2 ref={heading} id="business-application-title" tabIndex={-1}>Apply for a business workspace</h2>
    <p>Apply with your business details. New businesses need verification and a ₹999/month WINTERFELL subscription before workspace access.</p>
    {hasPending&&<div className="sq-list">
      <h3 ref={pendingHeading} tabIndex={-1}>Pending business applications</h3>
      {items?.map(item=><article key={item.id}><div><strong>{item.name}</strong><p>Pending verification</p><p>Workspace not active</p></div>{showPreparation&&busy===null&&!newApplication&&!uncertain&&
        <PreparationSnapshot key={sessionRef+":"+item.id} id={item.id} sessionRef={sessionRef} onExpired={onExpired}/>}</article>)}
      <p>No need to apply again. This page does not collect payment.</p>
      {!newApplication&&!uncertain&&<div className={styles.applicationActions}>
        <button ref={refresh} type="button" className="sq-outline" aria-disabled={busy!==null} onClick={()=>void reload()}>Refresh applications</button>
        <button type="button" className="sq-outline" onClick={()=>{focusDraft.current=true;setNewApplication(true);}}>Apply for a different business</button>
      </div>}
    </div>}
    {listError&&!uncertain&&<div>
      <p role="status">Application list unavailable.</p>
      <button ref={refresh} type="button" className="sq-outline" aria-disabled={busy!==null} onClick={()=>void reload()}>Refresh applications</button>
    </div>}
    {showForm&&<form className="sq-form" ref={form} onSubmit={send}>
      <label>Business name<input name="name" required maxLength={160} readOnly={busy==="submitting"||!!uncertain}/></label>
      <label>Business identifier<input name="slug" required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-business" readOnly={busy==="submitting"||!!uncertain}/></label>
      <label>Category<select name="category" disabled={busy==="submitting"||!!uncertain}><option value="healthcare">Healthcare</option><option value="salon">Salon</option><option value="spa">Spa</option><option value="diagnostics">Diagnostics</option><option value="bank">Bank</option><option value="other">Other</option></select></label>
      <label>Business timezone<input name="timezone" defaultValue="Asia/Kolkata" required maxLength={128} readOnly={busy==="submitting"||!!uncertain}/></label>
      <button ref={submit} className="sq-primary" aria-disabled={busy!==null||!!uncertain}>Submit business application</button>
    </form>}
    {uncertain&&<div>
      <button ref={verification} type="button" className="sq-outline" aria-disabled={busy!==null} onClick={()=>void reload(uncertain)}>Check for application</button>
      {canReturn&&<button type="button" className="sq-outline" onClick={()=>{submit.current?.focus();setUncertain(null);setError("");setCanReturn(false);}}>Return to draft</button>}
    </div>}
    {busy==="submitting"&&<p role="status">Submitting the application…</p>}
    {busy==="listing"&&uncertain&&<p role="status">Checking for the application…</p>}
    {items===null&&!listError&&!uncertain&&<p role="status">Checking for existing business applications…</p>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p role="status" className="sq-notice">{notice}</p>}
    <small>Live verification and subscription checkout are not available here yet. Existing business access is unchanged.</small>
  </section>;
}
