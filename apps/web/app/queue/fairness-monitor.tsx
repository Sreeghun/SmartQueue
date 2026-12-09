"use client";

import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {walkInSetupHref} from "../operations/walk-in-setup";
import {apiBase,ApiFailure,localDate,request} from "../../lib/schedule-api";
import type {Session,Tenant} from "../../lib/schedule-api";

type Lane={id:string;service_id:string;business_date:string;status:"open"|"paused"|"closed"};
type Snapshot=Omit<Lane,"id"|"service_id">&{as_of:string;waiting_count:number;oldest_issued_minutes:number|null;
  fifo_head_wait_minutes:number|null;fifo_head_rejoined:boolean;next_is_priority?:boolean;dispatch_guidance?:Guidance};
const guidanceText={
  queue_not_open:"Queue must be open before calling the next ticket.",
  no_waiting:"No walk-ins are waiting.",
  service_unavailable:"Walk-in dispatch is not enabled for this service.",
  no_free_staffed_counter:"No staffed counter is free. Finish the active call or check counter assignments.",
  no_eligible_reserve:"No eligible walk-in reserve today. Check your walk-in schedule. Appointment slots stay protected.",
  reserve_available:"Earliest eligible walk-in reserve",
} as const;
type Guidance={state:keyof typeof guidanceText;earliest_reserve_at:string|null};
function validGuidance(value:unknown):value is Guidance{
  if(!value||typeof value!=="object"||!("state" in value)||typeof value.state!=="string"||
    !Object.hasOwn(guidanceText,value.state)||!("earliest_reserve_at" in value))return false;
  return value.state==="reserve_available"?typeof value.earliest_reserve_at==="string"&&
    Number.isFinite(Date.parse(value.earliest_reserve_at)):value.earliest_reserve_at===null;
}
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const status=(value:unknown)=>value==="open"||value==="paused"||value==="closed";
const age=(value:unknown)=>value===null||(typeof value==="number"&&Number.isSafeInteger(value)&&value>=0);

export function QueueFairnessMonitor({tenant,session,onExpired}:{tenant:Tenant;session:Session;onExpired:()=>void}){
  const [lanes,setLanes]=useState<Lane[]>([]);
  const [names,setNames]=useState<Map<string,string>>(new Map());
  const [selected,setSelected]=useState("");
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [label,setLabel]=useState("");
  const [busy,setBusy]=useState(false);
  const [stale,setStale]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  useEffect(()=>{
    if(!snapshot)return;
    const timer=setTimeout(()=>setStale(true),60_000);
    return ()=>clearTimeout(timer);
  },[snapshot]);
  if(!["owner","manager","receptionist"].includes(tenant.role))return null;
  const key=session.session_id;
  const day=localDate(new Date().toISOString(),tenant.timezone);
  function begin(){
    if(active.current)return null;
    const controller=new AbortController();
    active.current=controller;setBusy(true);setSnapshot(null);setStale(false);setLabel("");
    return controller;
  }
  function finish(controller:AbortController){
    if(active.current===controller){active.current=null;setBusy(false);}
  }
  function failure(e:unknown,controller:AbortController){
    if(controller.signal.aborted)return;
    if(e instanceof ApiFailure&&e.status===401)onExpired();
    else if(e instanceof ApiFailure&&[403,404].includes(e.status)){
      setLanes([]);setSelected("");setNames(new Map());
      setLabel("Queue wait information is no longer available to this session.");
    }else setLabel("Could not read current queue wait information. Try refreshing.");
  }
  async function list(){
    const c=begin();
    if(!c)return;
    setLanes([]);setSelected("");
    try{
      const options={tenant:tenant.id,sessionRef:key,signal:c.signal};
      const [rows,services]=await Promise.all([
        request<Lane[]>(apiBase,"/queue/sessions",options),
        request<{items:{id:string;name:string}[]}>(apiBase,"/services",options),
      ]);
      if(c.signal.aborted)return;
      if(!Array.isArray(rows)||rows.length>100||!rows.every(row=>row&&uuid.test(row.id)&&
        typeof row.service_id==="string"&&status(row.status)&&typeof row.business_date==="string"))
        throw new Error("Invalid queue list");
      const current=rows.filter(row=>row.business_date===day);
      setLanes(current);
      setNames(new Map((services?.items??[]).filter(row=>typeof row.name==="string").map(row=>[row.id,row.name])));
      if(current.length===1)setSelected(current[0].id);
      if(!current.length)setLabel("No open or paused queues for today.");
    }catch(e){failure(e,c);}
    finally{finish(c);}
  }
  async function read(){
    const lane=lanes.find(row=>row.id===selected&&row.business_date===day);
    if(!lane)return;
    const c=begin();
    if(!c)return;
    try{
      const row=await request<Snapshot>(apiBase,"/queue/sessions/"+encodeURIComponent(lane.id)+"/fairness",{
        tenant:tenant.id,sessionRef:key,signal:c.signal,
      });
      if(c.signal.aborted)return;
      if(!row||row.business_date!==day||!status(row.status)||!Number.isFinite(Date.parse(row.as_of))||
        !Number.isInteger(row.waiting_count)||row.waiting_count<0||row.waiting_count>100||
        !age(row.oldest_issued_minutes)||!age(row.fifo_head_wait_minutes)||typeof row.fifo_head_rejoined!=="boolean"||
        (row.next_is_priority!==undefined&&typeof row.next_is_priority!=="boolean")||
        (row.dispatch_guidance!==undefined&&!validGuidance(row.dispatch_guidance)))throw new Error("Invalid queue snapshot");
      setSnapshot(row);
    }catch(e){failure(e,c);}
    finally{finish(c);}
  }
  const lane=lanes.find(item=>item.id===selected);
  const reserveSetup=lane&&snapshot?.dispatch_guidance?.state==="no_eligible_reserve"
    ?walkInSetupHref(tenant.id,lane.service_id):null;
  return <details className="sq-panel">
    <summary>Queue wait monitor</summary>
    <section className="sq-form" aria-label="Queue wait monitor">
      <p>Read-only. This does not change the order in which people are called.</p>
      <button type="button" className="sq-outline" disabled={busy} onClick={()=>void list()}>Load today&apos;s queues</button>
      {lanes.length>0&&<>
        <label>Queue to monitor<select value={selected} disabled={busy} onChange={event=>{
          if(active.current)return;
          setSelected(event.target.value);setSnapshot(null);setLabel("");
        }}>
          <option value="">Choose a queue</option>
          {lanes.map((lane,i)=><option key={lane.id} value={lane.id}>{names.get(lane.service_id)??"Queue "+(i+1)}</option>)}
        </select></label>
        <button type="button" className="sq-outline" disabled={busy||!selected} onClick={()=>void read()}>Refresh wait times</button>
      </>}
      {busy&&<p role="status">Checking queue wait information.</p>}
      {label&&<p role="status">{label}</p>}
      {snapshot&&(!stale?<div role="status" className="sq-panel">
        <p><strong>{snapshot.status[0].toUpperCase()+snapshot.status.slice(1)} · {snapshot.waiting_count} waiting</strong></p>
        {snapshot.oldest_issued_minutes!==null&&<p>Oldest ticket issued {snapshot.oldest_issued_minutes} min ago (not continuous wait).</p>}
        {snapshot.next_is_priority&&<p>The next ticket has staff-approved priority.</p>}
        {snapshot.fifo_head_wait_minutes!==null?
          <p>Next ticket has waited {snapshot.fifo_head_wait_minutes} min{snapshot.fifo_head_rejoined?" since rejoining":""}.</p>:
          snapshot.fifo_head_rejoined&&<p>Next ticket rejoined. Its current wait is not recorded.</p>}
        {snapshot.dispatch_guidance&&<p>
          {guidanceText[snapshot.dispatch_guidance.state]}
          {snapshot.dispatch_guidance.earliest_reserve_at&&<>
            {": "}{new Date(snapshot.dispatch_guidance.earliest_reserve_at).toLocaleTimeString("en-IN",{
              timeZone:tenant.timezone,hour:"numeric",minute:"2-digit",
            })}. Confirm availability before calling.
          </>}
        </p>}
        {reserveSetup&&<Link className="sq-outline" prefetch={false} href={reserveSetup}>Set up a walk-in reserve</Link>}
        <p>Snapshot: {new Date(snapshot.as_of).toLocaleTimeString("en-IN",{timeZone:tenant.timezone})} ({tenant.timezone}).</p>
      </div>:<p role="status">Wait information is out of date. Refresh wait times.</p>)}
    </section>
  </details>;
}