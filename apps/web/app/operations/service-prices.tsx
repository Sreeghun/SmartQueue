"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, Session } from "../../lib/schedule-api";
import { listedPrice, parseRupees } from "../../lib/service-price";
import styles from "./service-prices.module.css";

type Props = {
  session: Session; tenant: string; services: Service[];
  onChanged: () => void; onExpired: (sessionRef: string) => void;
};
type PriceState = {minor:number|null;version:number};
type EditorState = "ready"|"needs_check"|"unavailable";
const maxVersion=2_147_483_647;
const record=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
const inputPrice=(minor:number|null)=>minor===null?"":String(minor/100);

function readPrice(row:unknown,id:string):PriceState|null{
  if(!record(row)||row.id!==id||row.active!==true||typeof row.price_version!=="number"||
    !Number.isSafeInteger(row.price_version)||row.price_version<1||row.price_version>maxVersion||
    (row.price_minor!==null&&(typeof row.price_minor!=="number"||listedPrice(row.price_minor)===null)))return null;
  return {minor:row.price_minor,version:row.price_version};
}

function PriceForm({session,tenant,service,onChanged,onExpired}:
  Omit<Props,"services"> & {service:Service & {price_version:number}}) {
  const [current,setCurrent]=useState<PriceState>({minor:service.price_minor??null,version:service.price_version});
  const [text,setText]=useState(inputPrice(current.minor));
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [state,setState]=useState<EditorState>("ready");
  const unlistHelp=useId();
  const blank=text.trim()==="";
  const reviewingRemoval=state==="ready"&&blank&&current.minor!==null;
  const operation=useRef<AbortController|null>(null);
  const recheck=useRef<HTMLButtonElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const focusAfter=useRef(false);
  useEffect(()=>()=>operation.current?.abort(),[]);
  useEffect(()=>{
    if(busy||!focusAfter.current)return;
    focusAfter.current=false;
    const active=document.activeElement;
    if(active===document.body||active===recheck.current)(state==="ready"?input.current:recheck.current)?.focus({preventScroll:true});
  },[busy,state,error,notice]);

  async function reload(signal:AbortSignal,target?:{minor:number|null}){
    // The editor shows exactly the already loaded scoped services page. If its
    // service no longer appears here, leave the editor unavailable rather than guess.
    const response=await request<unknown>(apiBase,"/services",{tenant,sessionRef:session.session_id,signal});
    if(signal.aborted)return;
    if(!record(response)||!Array.isArray(response.items))throw new Error("Invalid services response");
    const matches=response.items.filter((value:unknown)=>record(value)&&value.id===service.id);
    if(matches.length===0||(matches.length===1&&matches[0].active===false)){
      setState("unavailable");setError("This service is no longer available for price editing.");return;
    }
    const fresh=matches.length===1?readPrice(matches[0],service.id):null;
    if(!fresh||fresh.version<current.version||
       (fresh.version===current.version&&fresh.minor!==current.minor))throw new Error("Unconfirmed price");
    setCurrent(fresh);
    setText(inputPrice(fresh.minor));
    setError("");
    setState("ready");
    setNotice(target&&fresh.minor===target.minor?"Listed price confirmed.":"Current price checked. Review it before making a new change.");
  }

  function readFailure(cause:unknown){
    if(cause instanceof ApiFailure&&cause.status===401){onExpired(session.session_id);return;}
    if(cause instanceof ApiFailure&&[403,404].includes(cause.status)){
      setState("unavailable");setError("This service is no longer available for price editing.");return;
    }
    setState("needs_check");setError("Could not check the current price. Try Check current price again.");
  }

  async function checkCurrent(){
    if(operation.current||state!=="needs_check")return;
    const controller=new AbortController();
    operation.current=controller;
    focusAfter.current=true;
    setBusy(true);setNotice("");
    try{await reload(controller.signal);}
    catch(cause){if(!controller.signal.aborted)readFailure(cause);}
    finally{
      if(operation.current===controller)operation.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    void write(false);
  }

  async function write(remove:boolean){
    if(operation.current||state!=="ready")return;
    const parsed=parseRupees(text);
    if(parsed===undefined){setError("Enter a price in rupees, with up to two decimal places, or leave it blank.");return;}
    if(parsed===current.minor||(parsed===null)!==remove)return;
    const controller=new AbortController();
    operation.current=controller;
    setBusy(true);setError("");setNotice("");
    try{
      const response=await request<unknown>(apiBase,"/services/"+encodeURIComponent(service.id)+"/price",{
        method:"PATCH",tenant,sessionRef:session.session_id,signal:controller.signal,
        body:{price_minor:parsed,expected_version:current.version},
      });
      if(controller.signal.aborted)return;
      const received=readPrice(response,service.id);
      if(!received||received.version!==current.version+1||received.minor!==parsed)throw new Error("Invalid save receipt");
      setState("needs_check");
      focusAfter.current=true;
      try{
        await reload(controller.signal,{minor:parsed});
        if(!controller.signal.aborted)onChanged();
      }catch(cause){if(!controller.signal.aborted)readFailure(cause);}
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){onExpired(session.session_id);return;}
      focusAfter.current=true;
      if(cause instanceof ApiFailure&&([403,404].includes(cause.status)||cause.code==="SERVICE_INACTIVE")){
        setState("unavailable");setError("This service is no longer available for price editing.");
      }else{
        setState("needs_check");
        setError(cause instanceof ApiFailure&&cause.code==="STALE_VERSION"?
          "The listed price changed. Check the current price before editing again.":
          "Could not confirm the save. Check the current price before making another change.");
      }
    }finally{
      if(operation.current===controller)operation.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }

  return <form className={`sq-form ${styles.editor}`} onSubmit={save} aria-label={service.name+" listed price"}>
    <p><strong>{service.name}</strong> · {state==="ready"?listedPrice(current.minor)??"No price listed":"Current price not confirmed"}</p>
    <label>Listed price for {service.name} (₹)
      <input ref={input} inputMode="decimal" maxLength={10} value={text} disabled={busy||state!=="ready"}
        aria-describedby={reviewingRemoval?unlistHelp:undefined}
        onChange={event=>{setText(event.target.value);setError("");setNotice("");}}/>
    </label>
    {reviewingRemoval&&<p id={unlistHelp} role="status">The saved price stays listed until you choose Remove listed price. Enter 0 to list ₹0.00 instead.</p>}
    <div className={`sq-actions ${styles.actions}`}>
      {reviewingRemoval?<><button className="sq-outline" type="button" disabled={busy} onClick={()=>{
        input.current?.focus();setText(inputPrice(current.minor));setError("");setNotice("");
      }}>Restore saved price</button>
        <button className="sq-primary" type="button" disabled={busy} aria-describedby={unlistHelp}
          onClick={()=>void write(true)}>Remove listed price</button></>:
        <button className="sq-primary" type="submit" disabled={busy||state!=="ready"||blank}>Save listed price</button>}
      {state==="needs_check"&&<button ref={recheck} className="sq-outline" type="button"
        aria-disabled={busy} onClick={()=>void checkCurrent()}>Check current price</button>}
    </div>
    {error&&<p className="sq-error" role="alert">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </form>;
}

export function ServicePrices({services,...props}:Props) {
  const editable=services.filter((s):s is Service & {price_version:number}=>
    s.active&&typeof s.price_version==="number");
  return <section className="sq-card" aria-label="Service prices">
    <h2>Service prices</h2>
    <p>Publish an informational price for appointment discovery. Clearing the input lets you review removing the listing. Enter 0 to show a listed price of ₹0.00. This does not collect payment.</p>
    {editable.length===0&&<p>No services are available for price editing.</p>}
    {editable.map(service=><PriceForm key={service.id+":"+service.price_version} service={service} {...props}/>)}
  </section>;
}
