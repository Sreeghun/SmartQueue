"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";

import { displayTokens, type DisplayToken } from "./display-data";
type Board = {status:"loading"|"ready"|"closed"|"offline";tokens:DisplayToken[]};

const nextStep:Record<DisplayToken["state"],string>={
  Called:"Go to the counter shown.",
  "Called again":"Go to the counter shown.",
  "On hold":"Stay seated until called again.",
  Serving:"Service is underway.",
};

export function WaitingRoom(){
  const [board,setBoard]=useState<Board>({status:"loading",tokens:[]});
  const [checking,setChecking]=useState(false);
  const retryRef=useRef<(()=>void)|null>(null);
  const statusRef=useRef<HTMLDivElement>(null);
  const retryButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const moveRetryFocus=()=>{
      if(document.activeElement===retryButton.current)statusRef.current?.focus();
    };
    let epoch=0;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let request:AbortController|undefined;
    const reload=()=>{
      const revision=++epoch;
      clearTimeout(timer);
      request?.abort();
      retryRef.current=null;
      setChecking(false);
      moveRetryFocus();
      const key=window.location.hash.slice(1);
      if(!/^[A-Za-z0-9_-]{43}$/.test(key)){
        setBoard({status:"closed",tokens:[]});
        return;
      }
      setBoard({status:"loading",tokens:[]});
      const poll=async()=>{
        if(request)return;
        clearTimeout(timer);
        const controller=new AbortController();
        request=controller;
        setChecking(true);
        const timeout=setTimeout(()=>controller.abort(),8000);
        try{
          const response=await fetch(apiBase+"/api/v1/waiting-room",{
            headers:{Authorization:"Display "+key},signal:controller.signal,
            credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
          });
          if(revision!==epoch)return;
          if(response.status===404||response.status===401||response.status===403){
            moveRetryFocus();
            setBoard({status:"closed",tokens:[]});
            return;
          }
          if(!response.ok)throw new Error("Unavailable");
          const snapshot=displayTokens(await response.json());
          if(revision!==epoch)return;
          moveRetryFocus();
          setBoard({status:"ready",tokens:snapshot});
        }catch{
          if(revision!==epoch)return;
          setBoard({status:"offline",tokens:[]});
        }finally{
          clearTimeout(timeout);
          if(request===controller){
            request=undefined;
            if(revision===epoch)setChecking(false);
          }
        }
        if(revision===epoch)timer=setTimeout(()=>void poll(),5000);
      };
      retryRef.current=()=>{
        if(revision!==epoch||request)return;
        void poll();
      };
      request=undefined;
      void poll();
    };
    const first=setTimeout(reload,0);
    window.addEventListener("hashchange",reload);
    return()=>{
      epoch++;retryRef.current=null;clearTimeout(first);clearTimeout(timer);request?.abort();
      window.removeEventListener("hashchange",reload);
    };
  },[]);

  const statusMessage={loading:"Connecting to the queue…",ready:board.tokens.length?"Live queue display":"No tokens called yet.",
    closed:"This display link is unavailable. Ask reception for a new one.",
    offline:checking?"Checking the queue connection…":"Connection interrupted. This display will retry."}[board.status];
  return <main id="wf-main" className="wf-display wf-public-queue" tabIndex={-1}>
    <header className="wf-display-head">
      <div><p className="sq-kicker wf-floor-brand">WINTERFELL / SERVICE FLOOR</p>
        <h1>Waiting room</h1>
        <p>Go to the counter only when your token says Called or Called again.</p>
      </div>
      <div className="wf-display-status" data-state={board.status} role="status" ref={statusRef} tabIndex={-1}>
        <span className="wf-display-indicator" aria-hidden="true"/>{statusMessage}
      </div>
    </header>
    <section aria-label="Current calls" aria-live="polite" aria-relevant="additions text" className="wf-display-grid">
      {board.tokens.map(t=>{
        const token=tokenLabel(t.token_number);
        const widthHints={
          "--wf-token-characters":token.length,
          "--wf-counter-digits":t.counter.length-"Counter ".length,
        } as CSSProperties;
        return <article className="wf-display-ticket" data-state={t.state} key={t.token_number} style={widthHints}>
          <span className="sq-kicker">{t.state}</span>
          <strong>{token}</strong>
          <span>{t.counter}</span>
          <p className="wf-display-next-step">{nextStep[t.state]}</p>
        </article>;
      })}
    </section>
    {board.tokens.length===0&&<div className="wf-display-empty">
      <p>{board.status==="ready"?"Please wait for your token to be called.":
        board.status==="closed"?"Visit reception for assistance.":
        board.status==="offline"?"Token information is hidden until the connection is restored.":"Checking for current calls."}</p>
      {board.status==="offline"&&<button type="button" className="wf-display-retry" ref={retryButton}
        aria-disabled={checking} onClick={()=>retryRef.current?.()}>
        {checking?"Checking…":"Try again"}
      </button>}
    </div>}
    <footer className="wf-display-footer">Please keep your token ready. Ask reception if you need assistance.</footer>
  </main>;
}
