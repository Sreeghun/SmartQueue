import {useCallback, useEffect, useRef, useState} from "react";
import {request} from "../../../packages/schedule-client/index";
import {favoritePath} from "./saved-paths";
import {confirmedFavorite,favoriteId,readFavoriteList,type Favorite} from "./saved-favorites-response";

export type {Favorite};
export type DiscoveryBusiness = Favorite & {timezone:string};
type Snapshot={scope:string; rows:Favorite[]|null; error?:string};
type Pending={scope:string;controller:AbortController};

export function useSavedBusinesses(base:string,account:string|undefined,token:string|undefined){
  const scope=JSON.stringify([base,account,token]);
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const read=useRef<Pending|null>(null);
  const write=useRef<Pending|null>(null);
  const current=account&&token&&snapshot?.scope===scope?snapshot:null;
  const rows=current?.rows??null;

  const refresh=useCallback(async(afterWrite=false)=>{
    if(!base||!account||!token||read.current?.scope===scope||(!afterWrite&&write.current?.scope===scope))return;
    const controller=new AbortController();
    read.current={scope,controller};
    setSnapshot({scope,rows:null});
    try{
      const rows=readFavoriteList(await request<unknown>(base,"/account/favorites",{token,signal:controller.signal}));
      if(!controller.signal.aborted)setSnapshot({scope,rows});
    }catch{
      if(!controller.signal.aborted)setSnapshot({scope,rows:null,error:afterWrite?
        "The change was saved. Reload saved businesses to see it.":"Saved businesses could not load. Try again."});
    }finally{
      if(read.current?.controller===controller)read.current=null;
    }
  },[account,base,token,scope]);

  useEffect(()=>{
    const timer=setTimeout(()=>void refresh(),0);
    return()=>{
      clearTimeout(timer);
      if(read.current?.scope===scope){read.current.controller.abort();read.current=null;}
      if(write.current?.scope===scope){write.current.controller.abort();write.current=null;}
    };
  },[refresh,scope]);

  async function toggle(business:Favorite){
    if(!base||!account||!token||rows===null||write.current||read.current||!favoriteId(business.id))return;
    const controller=new AbortController();
    write.current={scope,controller};
    setSnapshot({scope,rows:null});
    const expected=!rows.some(row=>row.id===business.id);
    try{
      const receipt=await request<unknown>(base,favoritePath(business.id),{
        method:"POST",body:{saved:expected},token,signal:controller.signal,
      });
      if(!confirmedFavorite(receipt,expected))throw new Error("Unconfirmed favorites receipt");
      if(!controller.signal.aborted)await refresh(true);
    }catch{
      if(!controller.signal.aborted)setSnapshot({scope,rows:null,error:"Change not confirmed. Reload saved businesses to check."});
    }finally{
      if(write.current?.controller===controller)write.current=null;
    }
  }
  return {rows,error:current?.error,busy:rows===null&&!current?.error,load:()=>refresh(),toggle};
}
