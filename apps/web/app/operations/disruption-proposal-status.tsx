"use client";

import {useEffect,useEffectEvent,useState} from "react";
import {apiBase,ApiFailure,formatTime,request,tokenLabel} from "../../lib/schedule-api";

const labels={
  pending:"Awaiting customer",accepted:"Accepted",declined:"Declined",expired:"Expired",
  superseded:"Original booking changed",
} as const;
type Status=keyof typeof labels;
type Row={proposal_id:string;token_number:number;status:Status;original_starts_at:string;proposed_starts_at:string;expires_at:string};
type Page={items:Row[];has_more:boolean};
const pageSize=20;
const instant=(v:unknown):v is string=>typeof v==="string"&&
  /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));

function parsePage(value:unknown):Page{
  if(!value||typeof value!=="object")throw new Error("Invalid proposal status");
  const data=value as Partial<Page>;
  if(!Array.isArray(data.items)||typeof data.has_more!=="boolean"||data.items.length>pageSize)
    throw new Error("Invalid proposal status");
  const seen=new Set<string>();
  const items=data.items.map(item=>{
    if(!item||typeof item.proposal_id!=="string"||!item.proposal_id||seen.has(item.proposal_id)||
      !Number.isSafeInteger(item.token_number)||item.token_number<1||!Object.hasOwn(labels,item.status)||
      !instant(item.original_starts_at)||!instant(item.proposed_starts_at)||!instant(item.expires_at))
      throw new Error("Invalid proposal status");
    seen.add(item.proposal_id);
    return {proposal_id:item.proposal_id,token_number:item.token_number,status:item.status,
      original_starts_at:item.original_starts_at,proposed_starts_at:item.proposed_starts_at,expires_at:item.expires_at};
  });
  return {items,has_more:data.has_more};
}

export function DisruptionProposalStatus({incident,tenant,sessionRef,timezone,onExpired}:{
  incident:string;tenant:string;sessionRef:string;timezone:string;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [offset,setOffset]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [snapshot,setSnapshot]=useState<{offset:number;refresh:number;result:Page|null;error:string}|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  const viewed=snapshot?.offset===offset&&snapshot.refresh===refresh?snapshot:null;
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const path="/schedule/disruptions/"+encodeURIComponent(incident)+"/proposals?limit="+pageSize+"&offset="+offset;
    void request<unknown>(apiBase,path,{tenant,sessionRef,signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)setSnapshot({offset,refresh,result:parsePage(data),error:""});
    }).catch(error=>{
      if(controller.signal.aborted)return;
      if(error instanceof ApiFailure&&error.status===401){expire();return;}
      setSnapshot({offset,refresh,result:null,error:"Could not load proposal status. Try refreshing."});
    });
    return ()=>controller.abort();
  },[open,offset,refresh,tenant,incident,sessionRef]);

  function toggle(){
    if(open){setOpen(false);setSnapshot(null);setOffset(0);return;}
    setSnapshot(null);setOpen(true);
  }
  return <>
    <button type="button" className="sq-outline" aria-expanded={open} onClick={toggle}>
      {open?"Hide proposal status":"View proposal status"}
    </button>
    {open&&<section className="sq-form" aria-label="Disruption proposal status">
      <p>Proposal status is read-only. Opening it won’t change an appointment.</p>
      <button type="button" className="sq-outline" onClick={()=>setRefresh(n=>n+1)}>Refresh proposal status</button>
      {!viewed&&<p role="status">Loading proposal status.</p>}
      {viewed?.error&&<p role="alert" className="sq-error">{viewed.error}</p>}
      {viewed?.result?.items.length===0&&<p>No proposals were issued from this disruption on this page.</p>}
      {!!viewed?.result?.items.length&&<ul className="sq-list">{viewed.result.items.map(row=><li key={row.proposal_id}>
        <strong>{tokenLabel(row.token_number)} · {labels[row.status]}</strong>
        <p>Original: {formatTime(row.original_starts_at,timezone)} · Proposed: {formatTime(row.proposed_starts_at,timezone)}</p>
        {row.status==="pending"&&<p>Respond by {formatTime(row.expires_at,timezone)}</p>}
      </li>)}</ul>}
      {offset>0&&<button className="sq-outline" type="button" onClick={()=>setOffset(v=>v-pageSize)}>Previous proposals</button>}
      {viewed?.result?.has_more&&offset<10000&&<button className="sq-outline" type="button" onClick={()=>setOffset(v=>v+pageSize)}>More proposals</button>}
    </section>}
  </>;
}
