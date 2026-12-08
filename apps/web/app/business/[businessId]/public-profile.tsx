"use client";

import Link from "next/link";
import { ArrowLeft, CalendarDays, MapPin, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { apiBase, ApiFailure, formatTime, request } from "../../../lib/schedule-api";
import type { Slot } from "../../../lib/schedule-api";
import { BusinessArt } from "../../book/visuals";
import { profilePaths, publishedAppointments } from "./profile-data";
import styles from "./public-profile.module.css";

type Profile={id:string;name:string;category:string;description:string;locality:string;timezone:string;rating:number|null;rating_count:number};
type Result<T>={phase:"loading"|"missing"|"failed"}|{phase:"ready";data:T;receivedAt:number};

function usePublicData<T>(path:string){
  const [attempt,setAttempt]=useState(0);
  const [result,setResult]=useState<Result<T>>({phase:"loading"});
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    void request<T>(apiBase,path,{signal}).then(data=>{
      if(!signal.aborted)setResult({phase:"ready",data,receivedAt:Date.now()});
    }).catch(error=>{
      if(!signal.aborted)setResult({phase:error instanceof ApiFailure&&error.status===404?"missing":"failed"});
    });
    return()=>controller.abort();
  },[path,attempt]);
  return {result,retry:()=>{setResult({phase:"loading"});setAttempt(value=>value+1);}};
}

function Appointments({businessId,path}:{businessId:string;path:string}){
  const {result,retry}=usePublicData<Slot[]>(path);
  const slots=result.phase==="ready"?publishedAppointments(result.data,businessId,result.receivedAt):[];
  const branches=Array.from(new Set(slots.flatMap(slot=>slot.branch_name?[slot.branch_name]:[])));
  return <section className={"sq-panel "+styles.panel} aria-labelledby="profile-appointments">
    <p className="sq-kicker">Appointments</p>
    <h2 id="profile-appointments">Upcoming published times</h2>
    <p className={styles.muted}>A preview of available appointments. Confirm the date and time in booking.</p>
    {result.phase==="loading"&&<p role="status">Checking appointment availability…</p>}
    {(result.phase==="failed"||result.phase==="missing")&&<>
      <p className="sq-error" role="alert">Appointment availability is temporarily unavailable.</p>
      <button className="sq-outline" type="button" onClick={retry}>Retry availability</button>
    </>}
    {result.phase==="ready"&&slots.length===0&&<p role="status">No available appointments are currently published.</p>}
    {branches.length>0&&<p><strong>Branches in these results:</strong> {branches.join(", ")}</p>}
    {slots.length>0&&<ul className={styles.times}>
      {slots.slice(0,6).map(slot=><li key={slot.id}>
        <CalendarDays size={20} aria-hidden="true"/>
        <div><strong>{slot.service}</strong>
          <p>{slot.professional}{slot.branch_name&&` · ${slot.branch_name}`}</p>
          <time dateTime={slot.starts_at}>{formatTime(slot.starts_at,slot.timezone)}</time>
        </div>
      </li>)}
    </ul>}
    <Link className="sq-primary" href="/book#discover">Go to appointment booking</Link>
  </section>;
}

export function BusinessProfile({businessId}:{businessId:string}){
  const [theme,setTheme]=useState("dark");
  const paths=profilePaths(businessId);
  const {result,retry}=usePublicData<Profile>(paths.profile);
  const data=result.phase==="ready"&&result.data.id===businessId?result.data:null;
  return <div className="sq-shell wf-customer" data-theme={theme}>
    <a className="sq-skip" href="#business-content">Skip to business details</a>
    <header className="sq-nav">
      <Link className="sq-brand" href="/book">WINTERFELL<span className="sq-ai">BOOKING</span></Link>
      <button className="sq-icon" type="button" aria-label={theme==="dark"?"Use light mode":"Use dark mode"}
        onClick={()=>setTheme(current=>current==="dark"?"light":"dark")}>
        {theme==="dark"?<Sun size={19}/>:<Moon size={19}/>}
      </button>
    </header>
    <main className={"sq-main "+styles.main} id="business-content">
      <Link className={styles.back} href="/book#discover"><ArrowLeft aria-hidden="true" size={17}/> Back to discovery</Link>
      {result.phase==="loading"&&<section className={"sq-panel "+styles.panel}>
        <h1>Business profile</h1><p role="status">Loading business details…</p>
      </section>}
      {result.phase==="missing"&&<section className={"sq-panel "+styles.panel}>
        <h1>Business not available</h1><p>This business could not be found or is no longer listed.</p>
      </section>}
      {(result.phase==="failed"||result.phase==="ready"&&!data)&&<section className={"sq-panel "+styles.panel}>
        <h1>Business profile</h1><p role="alert" className="sq-error">Could not load this business right now.</p>
        <button className="sq-outline" type="button" onClick={retry}>Retry profile</button>
      </section>}
      {data&&<>
        <section className={"sq-panel "+styles.hero}>
          <div className={styles.copy}>
            <p className="sq-kicker">{data.category}</p>
            <h1>{data.name}</h1>
            {data.locality&&<p className={styles.locality}><MapPin size={18} aria-hidden="true"/><span>{data.locality} <small>(business-provided)</small></span></p>}
            <p>{data.rating_count>0&&typeof data.rating==="number"
              ?`${data.rating.toFixed(1)} out of 5 from ${data.rating_count} verified ${data.rating_count===1?"rating":"ratings"}`
              :"No verified ratings yet."}</p>
          </div>
          <BusinessArt category={data.category}/>
        </section>
        <section className={"sq-panel "+styles.panel}>
          <h2>About this business</h2>
          <p className={styles.description}>{data.description||"No business description has been provided."}</p>
        </section>
        <Appointments businessId={businessId} path={paths.appointments}/>
      </>}
    </main>
    <footer className="sq-footer">WINTERFELL · Availability may change.</footer>
  </div>;
}
