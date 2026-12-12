"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {apiBase,request,type Session} from "../../lib/schedule-api";
import {readVisitStars} from "./rating-response";

const ratingTimeoutMs=12_000;
const unconfirmed="Rating change not confirmed. Check before saving again.";

type Result =
  | {state:"checking"}
  | {state:"ready";stars:number|null;message?:string}
  | {state:"saving"}
  | {state:"unavailable";message:string};

export function RateVisit({booking,session}:{booking:string;session:Session}){
  return <RatingEditor key={JSON.stringify([session.session_id,booking])} booking={booking} sessionRef={session.session_id}/>;
}

function RatingEditor({booking,sessionRef}:{booking:string;sessionRef:string}){
  const url="/account/ratings/"+encodeURIComponent(booking);
  const [result,setResult]=useState<Result>({state:"checking"});
  const [draft,setDraft]=useState(0);
  const [retryFocused,setRetryFocused]=useState(false);
  const active=useRef<AbortController|null>(null);
  const retry=useRef<HTMLButtonElement>(null);
  const form=useRef<HTMLFormElement>(null);
  const restoreFocus=useRef(false);

  const read=useCallback(async()=>{
    if(active.current)return;
    const controller=new AbortController();
    active.current=controller;
    setResult({state:"checking"});
    const timer=setTimeout(()=>{
      if(active.current!==controller)return;
      active.current=null;
      controller.abort();
      setResult({state:"unavailable",message:"Rating check took too long. Check again."});
    },ratingTimeoutMs);
    try{
      const stars=readVisitStars(await request<unknown>(apiBase,url,{sessionRef,signal:controller.signal}));
      if(stars===undefined)throw new Error("Unreadable rating");
      if(!controller.signal.aborted){
        setDraft(stars??0);
        setResult({state:"ready",stars});
      }
    }catch{
      if(!controller.signal.aborted)setResult({state:"unavailable",message:"Rating unavailable. Check again."});
    }finally{
      clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  },[sessionRef,url]);

  useEffect(()=>{
    const timer=setTimeout(()=>void read(),0);
    return ()=>{
      clearTimeout(timer);
      active.current?.abort();
      active.current=null;
    };
  },[read]);

  useEffect(()=>{
    if(result.state==="unavailable"&&restoreFocus.current&&document.activeElement===document.body)retry.current?.focus();
    if(result.state!=="saving")restoreFocus.current=false;
  },[result]);

  async function save(){
    if(active.current||result.state!=="ready"||draft===result.stars||draft<1||draft>5||!Number.isInteger(draft))return;
    const controller=new AbortController();
    active.current=controller;
    restoreFocus.current=!!form.current?.contains(document.activeElement);
    setResult({state:"saving"});
    const timer=setTimeout(()=>{
      if(active.current!==controller)return;
      active.current=null;
      controller.abort();
      setResult({state:"unavailable",message:unconfirmed});
    },ratingTimeoutMs);
    try{
      const stars=readVisitStars(await request<unknown>(apiBase,url,{
        method:"POST",sessionRef,signal:controller.signal,body:{stars:draft},
      }));
      if(stars!==draft)throw new Error("Unconfirmed rating");
      if(!controller.signal.aborted)setResult({state:"ready",stars,message:"Verified rating saved."});
    }catch{
      if(!controller.signal.aborted)setResult({state:"unavailable",message:unconfirmed});
    }finally{
      clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  }

  const checking=result.state==="checking";
  const saving=result.state==="saving";
  const editable=result.state==="ready"||saving;
  return <form ref={form} className="sq-form" onSubmit={event=>{event.preventDefault();void save();}}>
    {editable?<><label>Rate completed visit
      <select value={draft} disabled={saving} onChange={event=>setDraft(Number(event.target.value))}>
        <option value={0}>Choose rating</option>
        {[1,2,3,4,5].map(stars=><option key={stars} value={stars}>{stars} / 5</option>)}
      </select>
    </label>
    <button type="submit" className="sq-outline" aria-disabled={saving||draft===0||result.state==="ready"&&draft===result.stars}>
      {saving?"Saving rating…":"Save rating"}
    </button></>:<p>Rate completed visit</p>}
    {checking&&<p role="status">Checking rating…</p>}
    {result.state==="ready"&&result.message&&<p role="status">{result.message}</p>}
    {result.state==="unavailable"&&<p role="alert" className="sq-error">{result.message}</p>}
    {(result.state==="unavailable"||retryFocused)&&<button ref={retry} type="button" className="sq-outline"
      aria-disabled={checking||saving} onFocus={()=>setRetryFocused(true)} onBlur={()=>setRetryFocused(false)}
      onClick={()=>{if(!checking&&!saving)void read();}}>Check rating again</button>}
  </form>;
}
