"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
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
    let paused=false;
    let tabHidden=document.hidden;
    const invalidate=()=>{
      epoch++;
      clearTimeout(timer);
      request?.abort();
      request=undefined;
      retryRef.current=null;
    };
    const reload=()=>{
      if(paused||document.hidden)return;
      invalidate();
      const revision=epoch;
      setChecking(false);
      moveRetryFocus();
      const key=window.location.hash.slice(1);
      if(!/^[A-Za-z0-9_-]{43}$/.test(key)){
        setBoard({status:"closed",tokens:[]});
        return;
      }
      setBoard({status:"loading",tokens:[]});
      const poll=async()=>{
        if(request||document.hidden)return;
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
      void poll();
    };
    const first=setTimeout(reload,0);
    const clearSnapshot=()=>{
      clearTimeout(first);
      invalidate();
      // Remove the snapshot before a hidden or frozen page can be shown again.
      flushSync(()=>{
        moveRetryFocus();
        setChecking(false);
        setBoard({status:"loading",tokens:[]});
      });
    };
    const leave=()=>{
      paused=true;
      clearSnapshot();
    };
    const visibility=()=>{
      const hidden=document.hidden;
      if(hidden===tabHidden)return;
      tabHidden=hidden;
      if(paused)return;
      if(hidden)clearSnapshot();
      else reload();
    };
    const restore=()=>{
      if(!paused)return;
      paused=false;
      reload();
    };
    window.addEventListener("hashchange",reload);
    window.addEventListener("pagehide",leave);
    window.addEventListener("pageshow",restore);
    document.addEventListener("visibilitychange",visibility);
    return()=>{
      clearTimeout(first);
      invalidate();
      window.removeEventListener("hashchange",reload);
      window.removeEventListener("pagehide",leave);
      window.removeEventListener("pageshow",restore);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[]);

  const statusMessage={loading:"Connecting to the queue…",ready:board.tokens.length?"Live queue display":"No tokens called yet.",
    closed:"This display link is unavailable. Ask reception for a new one.",
    offline:checking?"Checking the queue connection…":"Connection interrupted. This display will retry."}[board.status];
  // Keep complete call announcements separate from visual card updates. A stable
  // order avoids moving (and re-announcing) unchanged calls when the API reorders rows.
  const calls=board.tokens.filter(t=>t.state==="Called"||t.state==="Called again")
    .sort((a,b)=>a.token_number-b.token_number);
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
    <div aria-live="polite" aria-relevant="additions" className="wf-display-announcements">
      {calls.map(t=><p key={`${t.token_number}:${t.state}:${t.counter}`}>
        {tokenLabel(t.token_number)}: {t.state}. Go to {t.counter}.
      </p>)}
    </div>
    <section aria-label="Current calls" className="wf-display-grid">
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
