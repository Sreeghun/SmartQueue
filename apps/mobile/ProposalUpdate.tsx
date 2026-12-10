import {useIsFocused} from "@react-navigation/native";
import {useEffect,useState} from "react";
import type {ReactNode} from "react";
import {AppState,Platform} from "react-native";
import {ApiFailure,request} from "../../packages/schedule-client/index";
import {latestProposalExpiry,proposalPath} from "./lib/reschedule-proposals";

const pollMs=20_000;

export function ProposalUpdate({base,token,children}:{
  base:string;token:string;children:(expiresAt:number)=>ReactNode;
}){
  const focused=useIsFocused();
  const [expiry,setExpiry]=useState<number|null>(null);
  useEffect(()=>{
    if(!focused)return;
    const web=Platform.OS==="web"&&typeof document!=="undefined";
    const visible=()=>web?!document.hidden:AppState.currentState==="active";
    let stopped=false;
    let notBefore=0;
    let pollTimer:ReturnType<typeof setTimeout>|undefined;
    let expiryTimer:ReturnType<typeof setTimeout>|undefined;
    let current:AbortController|undefined;
    function schedule(){
      clearTimeout(pollTimer);
      if(!stopped&&visible()&&!current)
        pollTimer=setTimeout(()=>void poll(),Math.max(0,notBefore-Date.now()));
    }
    async function poll(){
      if(stopped||!visible()||current)return;
      const controller=new AbortController();
      current=controller;
      const timeout=setTimeout(()=>controller.abort(),8000);
      let delay=pollMs;
      try{
        const data=await request<unknown>(base,proposalPath,{token,signal:controller.signal});
        if(stopped||current!==controller||!visible())return;
        if(controller.signal.aborted){setExpiry(null);return;}
        clearTimeout(expiryTimer);
        const next=latestProposalExpiry(data,Date.now());
        setExpiry(next);
        if(next!==null)expiryTimer=setTimeout(()=>{setExpiry(null);},Math.min(2147483647,Math.max(0,next-Date.now())));
      }catch(cause){
        if(stopped||current!==controller||!visible())return;
        setExpiry(null);
        if(cause instanceof ApiFailure&&cause.status===401)stopped=true;
        if(cause instanceof ApiFailure&&cause.status===429)delay=Math.max(pollMs,(cause.retryAfter??20)*1000);
      }finally{
        clearTimeout(timeout);
        if(current===controller){current=undefined;notBefore=Date.now()+delay;schedule();}
      }
    }
    function onVisibility(){
      if(visible()){schedule();return;}
      clearTimeout(pollTimer);clearTimeout(expiryTimer);
      current?.abort();current=undefined;setExpiry(null);
    }
    if(web)document.addEventListener("visibilitychange",onVisibility);
    const subscription=web?undefined:AppState.addEventListener("change",onVisibility);
    schedule();
    return ()=>{
      stopped=true;clearTimeout(pollTimer);clearTimeout(expiryTimer);
      current?.abort();current=undefined;
      if(web)document.removeEventListener("visibilitychange",onVisibility);
      subscription?.remove();setExpiry(null);
    };
  },[base,focused,token]);
  return focused&&expiry!==null ? <>{children(expiry)}</> : null;
}
