"use client";

import { useEffect, useId, useRef, useState } from "react";
import { apiBase, ApiFailure, formatTime, localDate, request, tokenLabel } from "../../lib/schedule-api";
import type { Session, Tenant } from "../../lib/schedule-api";
import styles from "./closed-ticket-history.module.css";

type Ticket = {token_number:number;status:"cancelled"|"completed";closed_at:string};
type Outcome = "all"|Ticket["status"];
type History = {items:Ticket[]; capped:boolean};
type State = {status:"idle"|"loading"|"failed"|"denied"|"timed_out"}|{status:"ready"; history:History};
const limit=50;
const readTimeoutMs=10000;
const utc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const hasHistoryRole=(role:Tenant["role"])=>["owner","manager","receptionist"].includes(role);
const record=(data:unknown):data is Record<string,unknown>=>typeof data==="object"&&data!==null&&!Array.isArray(data);

function decode(data:unknown,businessDate:string,timezone:string):History{
  if(!record(data)||typeof data.capped!=="boolean"||!Array.isArray(data.items)||data.items.length>limit||
      (data.capped&&data.items.length!==limit))throw new Error("Invalid closed ticket history");
  const ids=new Set<number>();
  const items=data.items.map((row:unknown)=>{
    if(!record(row)||typeof row.token_number!=="number"||!Number.isSafeInteger(row.token_number)||
       row.token_number<1||ids.has(row.token_number)||(row.status!=="cancelled"&&row.status!=="completed")||typeof row.closed_at!=="string"||
       !utc.test(row.closed_at)||!Number.isFinite(Date.parse(row.closed_at)))
      throw new Error("Invalid closed ticket history");
    if(new Date(row.closed_at).toISOString().slice(0,19)!==row.closed_at.slice(0,19)||
       localDate(row.closed_at,timezone)!==businessDate)throw new Error("Invalid closed ticket date");
    ids.add(row.token_number);
    return {token_number:row.token_number,status:row.status,closed_at:row.closed_at} satisfies Ticket;
  });
  return {items,capped:data.capped};
}

type Props={session:Session;tenant:Tenant;laneId:string;businessDate:string;onExpired:()=>void};

function HistoryPanel({session,tenant,laneId,businessDate,onExpired}:Props){
  const title=useId();
  const open=useRef(false);
  const running=useRef<AbortController|null>(null);
  const [state,setState]=useState<State>({status:"idle"});
  const [outcome,setOutcome]=useState<Outcome>("all");
  useEffect(()=>()=>running.current?.abort(),[]);

  async function read(){
    if(!open.current||running.current)return;
    const controller=new AbortController();
    running.current=controller;
    setState({status:"loading"});
    const timer=window.setTimeout(()=>{
      if(running.current!==controller)return;
      running.current=null;
      controller.abort();
      setState({status:"timed_out"});
    },readTimeoutMs);
    try{
      const data=await request<unknown>(apiBase,`/queue/sessions/${encodeURIComponent(laneId)}/closed-tickets?include_completed=true`,{
        tenant:tenant.id,sessionRef:session.session_id,signal:controller.signal,
      });
      if(!controller.signal.aborted)setState({status:"ready",history:decode(data,businessDate,tenant.timezone)});
    }catch(cause){
      if(controller.signal.aborted)return;
      if(cause instanceof ApiFailure&&cause.status===401){
        setState({status:"denied"});onExpired();
      }else setState({status:cause instanceof ApiFailure&&[403,404].includes(cause.status)?"denied":"failed"});
    }finally{
      window.clearTimeout(timer);
      if(running.current===controller)running.current=null;
    }
  }

  const history=state.status==="ready"?state.history:null;
  const visible=history?.items.filter(row=>outcome==="all"||row.status===outcome)??[];
  const range=history?.capped?"the latest 50 closed tickets":"today’s closed tickets";
  const report=history&&(
    history.items.length===0?"No closed tickets for this queue today.":
    outcome==="all"?(history.capped?"Showing the latest 50 closed tickets. Earlier closures are not shown.":""):
    visible.length===0?`No ${outcome} tickets in ${range}.`:
    `Showing ${visible.length} ${outcome} ${visible.length===1?"ticket":"tickets"} in ${range}.`
  );

  return <details className={styles.history} onToggle={event=>{
    open.current=event.currentTarget.open;
    if(open.current)void read();
    else{
      running.current?.abort();running.current=null;
      setState({status:"idle"});setOutcome("all");
    }
  }}>
    <summary id={title}>Recently closed tickets</summary>
    {state.status!=="idle"&&<section aria-labelledby={title}>
      <p>Completed and cancelled walk-ins for this business day.</p>
      <button type="button" className="sq-outline" aria-disabled={state.status==="loading"}
        onClick={()=>void read()}>Refresh closed tickets</button>
      {state.status==="loading"&&<p role="status">Loading closed tickets.</p>}
      {state.status==="timed_out"&&<p role="alert" className="sq-error">Closed tickets took too long to load. Refresh closed tickets to try again.</p>}
      {state.status==="failed"&&<p role="alert" className="sq-error">Could not load closed tickets. Use Refresh closed tickets to try again.</p>}
      {state.status==="denied"&&<p role="alert" className="sq-error">Closed tickets are not available for this queue or account.</p>}
      {history&&history.items.length>0&&<label className={styles.filter}>Ticket outcome
        <select value={outcome} onChange={event=>{
          const value=event.target.value;
          if(value==="all"||value==="completed"||value==="cancelled")setOutcome(value);
        }}>
          <option value="all">All outcomes</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
        </select>
      </label>}
      {report&&<p role="status">{report}</p>}
      {visible.length>0&&<ul>{visible.map(row=><li key={row.token_number}>
        <strong>{tokenLabel(row.token_number)}</strong> · {row.status==="completed"?"Completed":"Cancelled"}
        <time dateTime={row.closed_at}>{formatTime(row.closed_at,tenant.timezone)}</time>
      </li>)}</ul>}
    </section>}
  </details>;
}

export function ClosedTicketHistory(props:Props){
  if(!hasHistoryRole(props.tenant.role))return null;
  const key=JSON.stringify([props.session.session_id,props.tenant.id,props.tenant.role,props.tenant.timezone,props.laneId,props.businessDate]);
  return <HistoryPanel key={key} {...props}/>;
}
