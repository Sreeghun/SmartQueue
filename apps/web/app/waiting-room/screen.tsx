"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { apiBase, tokenLabel } from "../../lib/schedule-api";

import { displayTokens, type DisplayToken } from "./display-data";
type Board = {status:"loading"|"ready"|"closed"|"offline";tokens:DisplayToken[]};

export function WaitingRoom(){
  const [board,setBoard]=useState<Board>({status:"loading",tokens:[]});
  useEffect(()=>{
    let epoch=0;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let request:AbortController|undefined;
    const reload=()=>{
      const revision=++epoch;
      clearTimeout(timer);
      request?.abort();
      const key=window.location.hash.slice(1);
      if(!/^[A-Za-z0-9_-]{43}$/.test(key)){
        setBoard({status:"closed",tokens:[]});
        return;
      }
      setBoard({status:"loading",tokens:[]});
      const poll=async()=>{
        const controller=new AbortController();
        request=controller;
        const timeout=setTimeout(()=>controller.abort(),8000);
        try{
          const response=await fetch(apiBase+"/api/v1/waiting-room",{
            headers:{Authorization:"Display "+key},signal:controller.signal,
            credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
          });
          if(revision!==epoch)return;
          if(response.status===404||response.status===401||response.status===403){
            setBoard({status:"closed",tokens:[]});
            return;
          }
          if(!response.ok)throw new Error("Unavailable");
          const snapshot=displayTokens(await response.json());
          if(revision!==epoch)return;
          setBoard({status:"ready",tokens:snapshot});
        }catch{
          if(revision!==epoch)return;
          setBoard({status:"offline",tokens:[]});
        }finally{clearTimeout(timeout);}
        if(revision===epoch)timer=setTimeout(()=>void poll(),5000);
      };
      void poll();
    };
    const first=setTimeout(reload,0);
    window.addEventListener("hashchange",reload);
    return()=>{
      epoch++;clearTimeout(first);clearTimeout(timer);request?.abort();
      window.removeEventListener("hashchange",reload);
    };
  },[]);

  const statusMessage={loading:"Connecting to the queue…",ready:board.tokens.length?"Live queue display":"No tokens called yet.",
    closed:"This display link is unavailable. Ask reception for a new one.",
    offline:"Connection interrupted. Reconnecting…"}[board.status];
  return <main id="wf-main" className="wf-display wf-public-queue" tabIndex={-1}>
    <header className="wf-display-head">
      <div><p className="sq-kicker wf-floor-brand">WINTERFELL / SERVICE FLOOR</p>
        <h1>Waiting room</h1>
        <p>Go to the numbered counter when your token is called.</p>
      </div>
      <div className="wf-display-status" data-state={board.status} role="status">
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
        </article>;
      })}
    </section>
    {board.tokens.length===0&&<div className="wf-display-empty">
      <p>{board.status==="ready"?"Please wait for your token to be called.":
        board.status==="closed"?"Visit reception for assistance.":
        board.status==="offline"?"Token information is hidden until the connection is restored.":"Checking for current calls."}</p>
    </div>}
    <footer className="wf-display-footer">Please keep your token ready. Ask reception if you need assistance.</footer>
  </main>;
}
