"use client";

import {useEffect,useEffectEvent,useRef,useState} from "react";
import {apiBase,ApiFailure,formatTime,request} from "../../lib/schedule-api";
import type {Session,Tenant} from "../../lib/schedule-api";

const closed={
  accepted:"Accepted",declined:"Declined",expired:"Expired",revoked:"Withdrawn",
} as const;
const replacement={offered:"Offered",...closed};
type Closed=keyof typeof closed;
type OfferHistoryRow={offer_id:string;service:string;branch_name:string|null;starts_at:string;expires_at:string;
  status:Closed;replacement_status?:keyof typeof replacement|null};
type ReceiptPage={items:OfferHistoryRow[];has_more:boolean};
const pageSize=20;
const historyTimeoutMs=10_000;
const time=(value:unknown)=>typeof value==="string"&&/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

function parseHistory(raw:unknown):ReceiptPage{
  const value=raw as Partial<ReceiptPage>|null;
  if(!Array.isArray(value?.items)||value.items.length>pageSize||typeof value.has_more!=="boolean")
    throw new Error("Invalid offer history");
  const ids=new Set<string>();
  const items=value.items.map(row=>{
    if(!row||typeof row.offer_id!=="string"||!row.offer_id||ids.has(row.offer_id)||
      typeof row.service!=="string"||!row.service||!(row.branch_name===null||typeof row.branch_name==="string")||
      !time(row.starts_at)||!time(row.expires_at)||!Object.hasOwn(closed,row.status)||
      (row.replacement_status!=null&&!Object.hasOwn(replacement,row.replacement_status)))
      throw new Error("Invalid offer history");
    ids.add(row.offer_id);
    return row;
  });
  return {items,has_more:value.has_more};
}

export function WaitlistOfferHistory({tenant,session,onExpired}:{tenant:Tenant;session:Session;onExpired:()=>void}){
  const [open,setOpen]=useState(false);
  const [offset,setOffset]=useState(0);
  const [rev,setRev]=useState(0);
  const [snapshot,setSnapshot]=useState<{key:string;value:ReceiptPage|null}|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const expire=useEffectEvent(()=>onExpired());
  const key=[tenant.id,session.session_id,offset,rev].join(":");
  const loaded=snapshot?.key===key?snapshot:null;
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    const timeout=setTimeout(()=>{
      abort.abort();
      setSnapshot({key,value:null});
    },historyTimeoutMs);
    void request<unknown>(apiBase,
      `/appointment-waitlist/staff/offers/history?limit=${pageSize}&offset=${offset}`,
      {tenant:tenant.id,sessionRef:session.session_id,signal:abort.signal}).then(reply=>{
      if(!abort.signal.aborted)setSnapshot({key,value:parseHistory(reply)});
    }).catch(e=>{
      if(abort.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      setSnapshot({key,value:null});
    }).finally(()=>clearTimeout(timeout));
    return ()=>{clearTimeout(timeout);abort.abort();};
  },[key,offset,open,session.session_id,tenant.id]);
  function movePage(next:number){
    heading.current?.focus();
    setOffset(next);
  }
  return <>
    <button type="button" className="sq-outline" aria-expanded={open} onClick={()=>{
      setOpen(!open);setOffset(0);setSnapshot(null);
    }}>{open?"Hide offer history":"View offer history"}</button>
    {open&&<section aria-label="Closed waitlist offers" className="sq-form">
      <h3 ref={heading} tabIndex={-1}>Offer history · page {offset/pageSize+1}</h3>
      <p>Closed offers and any direct automatic replacement. This list does not book or reissue an offer.</p>
      <button className="sq-outline" type="button" onClick={()=>setRev(v=>v+1)}>Refresh offer history</button>
      {!loaded&&<p role="status">Loading offer history.</p>}
      {loaded?.value===null&&<p role="alert">Offer history could not be loaded. Try refreshing.</p>}
      {loaded?.value?.items.length===0&&<p>No closed offers on this page.</p>}
      {!!loaded?.value?.items.length&&<ul className="sq-list">{loaded.value.items.map(row=><li key={row.offer_id}>
        <strong>{row.service} · {closed[row.status]}</strong>
        <p>{formatTime(row.starts_at,tenant.timezone)}{row.branch_name?" · "+row.branch_name:""}</p>
        <p>Hold deadline: {formatTime(row.expires_at,tenant.timezone)}</p>
        {row.replacement_status&&<p>Automatic replacement: {replacement[row.replacement_status]}</p>}
      </li>)}</ul>}
      {offset>0&&<button type="button" className="sq-outline" onClick={()=>movePage(offset-pageSize)}>Previous offers</button>}
      {loaded?.value?.has_more&&offset<1000&&<button type="button" className="sq-outline" onClick={()=>movePage(offset+pageSize)}>More offers</button>}
    </section>}
  </>;
}
