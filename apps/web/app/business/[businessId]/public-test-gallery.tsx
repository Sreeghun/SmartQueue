"use client";

import {useEffect,useState,useSyncExternalStore} from "react";
import {boundedPng} from "../../../lib/media-response";
import {isBusinessId} from "./profile-data";
import styles from "./public-profile.module.css";

const configured=process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY==="true";
const loopback=new Set(["localhost","127.0.0.1","[::1]"]);
const noSubscription=()=>()=>{};
const isLocalTest=()=>configured&&typeof window!=="undefined"&&loopback.has(window.location.hostname);
const ttl=30_000;
const maxManifestBytes=1024;
type Photo={id:string;src:string;position:number};

function mediaIds(body:unknown){
  if(!Array.isArray(body)||body.length>6)return [];
  const ids=new Set<string>();
  for(const row of body){
    const id=row?.media_id;
    if(typeof id!=="string"||!isBusinessId(id)||id!==id.toLowerCase()||ids.has(id))return [];
    ids.add(id);
  }
  return [...ids];
}
async function manifest(response:Response){
  if(!/^application\/json(?:;|$)/i.test(response.headers.get("Content-Type")??"")){
    await response.body?.cancel().catch(()=>{});
    return [];
  }
  const reader=response.body?.getReader();
  if(!reader)return [];
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let text="",size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxManifestBytes)return [];
      text+=decoder.decode(value,{stream:true});
    }
    return mediaIds(JSON.parse(text+decoder.decode()));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

export function PublicTestGallery({businessId}:{businessId:string}){
  const active=useSyncExternalStore(noSubscription,isLocalTest,()=>false);
  return active&&isBusinessId(businessId)?<Gallery key={businessId} businessId={businessId}/>:null;
}

function Gallery({businessId}:{businessId:string}){
  const [photos,setPhotos]=useState<Photo[]>([]);
  useEffect(()=>{
    const endpoint="/api/v1/businesses/"+businessId+"/test-gallery";
    let ctrl:AbortController|undefined;
    let retry:ReturnType<typeof setTimeout>|undefined;
    const urls=new Set<string>();
    const dispose=()=>{
      ctrl?.abort();clearTimeout(retry);
      for(const url of urls)URL.revokeObjectURL(url);
      urls.clear();
    };
    const refresh=async()=>{
      dispose();setPhotos([]);
      if(document.hidden)return;
      const current=new AbortController();ctrl=current;
      const {signal}=current;
      const timeout=setTimeout(()=>current.abort(),5000);
      const options={signal,cache:"no-store",credentials:"omit",redirect:"error",mode:"same-origin"} as const;
      try{
        const response=await fetch(endpoint,{...options,headers:{Accept:"application/json"}});
        if(!response.ok)return;
        const ids=await manifest(response);
        // Fetch sequentially: keep request concurrency and buffered bytes bounded.
        const seen:Photo[]=[];
        for(const [index,id] of ids.entries()){
          try{
            const image=await fetch(endpoint+"/"+id,{...options,headers:{Accept:"image/png"}});
            if(!image.ok)continue;
            const blob=await boundedPng(image);
            if(signal.aborted)return;
            const src=URL.createObjectURL(blob);
            urls.add(src);seen.push({id,src,position:index+1});
          }catch{if(signal.aborted)return;}
        }
        if(!signal.aborted)setPhotos(seen);
      }catch{
        // Gallery outages should not affect booking or public profile details.
      }finally{
        clearTimeout(timeout);
        if(ctrl===current)retry=setTimeout(()=>void refresh(),ttl);
      }
    };
    const visible=()=>{void refresh();};
    // Deferring lets React development replay cancel the first mount before any fetch.
    retry=setTimeout(visible,0);
    document.addEventListener("visibilitychange",visible);
    return()=>{dispose();ctrl=undefined;document.removeEventListener("visibilitychange",visible);};
  },[businessId]);

  if(!photos.length)return null;
  return <section className={"sq-panel "+styles.panel} aria-labelledby="business-test-gallery">
    <p className="sq-kicker">Local test · Sample images</p>
    <h2 id="business-test-gallery">Business photos</h2>
    <ul className={styles.gallery}>
      {photos.map(photo=><li key={photo.id}>
        {/* eslint-disable-next-line @next/next/no-img-element -- use browser-local validated bytes, never an image proxy */}
        <img src={photo.src} alt={`Business gallery photo ${photo.position}`} width={360} height={240}
          onError={()=>{URL.revokeObjectURL(photo.src);setPhotos(old=>old.filter(entry=>entry.src!==photo.src));}}/>
      </li>)}
    </ul>
  </section>;
}
