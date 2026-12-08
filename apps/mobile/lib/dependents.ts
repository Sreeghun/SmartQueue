import {useCallback,useEffect,useRef,useState} from "react";
import type {Dependent} from "../../../packages/schedule-client/index";
import {listDependents} from "./dependents-api";

export function useDependents(base:string,token?:string){
  const [data,setData]=useState<{token:string;profiles:Dependent[]|null;error:string}|null>(null);
  const read=useRef<AbortController|null>(null);
  const load=useCallback(async()=>{
    if(!base||!token)return;
    read.current?.abort();
    const controller=new AbortController();
    read.current=controller;
    try{
      const profiles=await listDependents(base,token,controller.signal);
      if(!controller.signal.aborted)setData({token,profiles,error:""});
    }catch(e){
      if(!controller.signal.aborted)setData({token,profiles:null,error:e instanceof Error?e.message:"Could not load dependent profiles."});
    }finally{if(read.current===controller)read.current=null;}
  },[base,token]);
  useEffect(()=>{
    const timeout=setTimeout(()=>void load(),0);
    return()=>{clearTimeout(timeout);read.current?.abort();};
  },[load]);
  return {profiles:token&&data?.token===token?data.profiles:null,error:token&&data?.token===token?data.error:"",load};
}
