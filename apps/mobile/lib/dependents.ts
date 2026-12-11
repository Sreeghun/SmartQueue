import {useCallback,useEffect,useRef,useState} from "react";
import type {Dependent} from "../../../packages/schedule-client/index";
import {listDependents} from "./dependents-api";

const readTimeoutMs=10_000;
type Read = {scope:string; profiles:Dependent[]|null; error:string};
export function useDependents(base:string,token?:string){
  const scope=JSON.stringify([base,token]);
  const [data,setData]=useState<Read|null>(null);
  const read=useRef<{scope:string;controller:AbortController}|null>(null);
  const load=useCallback(async()=>{
    if(!base||!token||read.current?.scope===scope)return;
    read.current?.controller.abort();
    const controller=new AbortController();
    read.current={scope,controller};
    setData({scope,profiles:null,error:""});
    const timer=setTimeout(()=>{
      if(read.current?.controller!==controller||controller.signal.aborted)return;
      read.current=null;
      controller.abort();
      setData({scope,profiles:null,error:"Dependent profile lookup timed out."});
    },readTimeoutMs);
    try{
      const profiles=await listDependents(base,token,controller.signal);
      if(!controller.signal.aborted)setData({scope,profiles,error:""});
    }catch(e){
      if(!controller.signal.aborted)setData({scope,profiles:null,error:e instanceof Error?e.message:"Could not load dependent profiles."});
    }finally{
      clearTimeout(timer);
      if(read.current?.controller===controller)read.current=null;
    }
  },[base,token,scope]);
  useEffect(()=>{
    const timeout=setTimeout(()=>void load(),0);
    return()=>{
      clearTimeout(timeout);
      if(read.current?.scope===scope){
        read.current.controller.abort();
        read.current=null;
      }
    };
  },[load,scope]);
  const current=token&&data?.scope===scope?data:null;
  return {profiles:current?.profiles??null,error:current?.error??"",load};
}
