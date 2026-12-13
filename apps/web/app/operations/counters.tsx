"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, request } from "../../lib/schedule-api";
import type { Service, Session, Tenant } from "../../lib/schedule-api";
import styles from "./counters.module.css";

type Counter = { id:string; name:string; service_id:string; assigned_user_ids:string[] };
type CounterStaff = { user_id:string; role:string };
type Review = {counterId:string; counterName:string; member:CounterStaff};
type Props = {session:Session; tenant:Tenant; services:Service[]; onExpired:()=>void};
const rosterTimeoutMs=10_000;
const assignmentPath=(counter:string,member:string)=>`/queue/counters/${encodeURIComponent(counter)}/assignments/${encodeURIComponent(member)}`;
const staffLabel=(member:CounterStaff)=>`${member.role.replaceAll("_"," ")} / ${member.user_id.slice(0,8)}`;

export function CounterStudio(props:Props){
  return <CounterStudioScope key={JSON.stringify([props.session.session_id,props.tenant.id,props.tenant.role])} {...props}/>;
}

function CounterStudioScope({session,tenant,services,onExpired}:Props){
  const [counters,setCounters]=useState<Counter[]>([]);
  const [staff,setStaff]=useState<CounterStaff[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [busy,setBusy]=useState(false);
  const [checking,setChecking]=useState(false);
  const checkingRoster=useRef<AbortController|null>(null);
  const checkingTimer=useRef<number|null>(null);
  const rosterTimedOut=useRef(false);
  const [notice,setNotice]=useState("");
  const [awaitingRoster,setAwaitingRoster]=useState(false);
  const [error,setError]=useState("");
  const [approval,setApproval]=useState<Review|null>(null);
  const [removal,setRemoval]=useState<{counterId:string;memberId:string}|null>(null);
  const removalKeep=useRef<HTMLButtonElement>(null);
  const removalTrigger=useRef<HTMLButtonElement|null>(null);
  const restoreRemovalFocus=useRef(false);
  const removalVersion=useRef(0);
  const removalSending=useRef(false);
  const approvalInput=useRef<HTMLInputElement>(null);
  const counterHeading=useRef<HTMLHeadingElement>(null);
  const assignmentTrigger=useRef<HTMLButtonElement|null>(null);
  const restoreAssignmentFocus=useRef(false);
  const command=useRef<AbortController|null>(null);
  const approvalSending=useRef(false);
  const [sendingAssignment,setSendingAssignment]=useState(false);
  const invalidateRemoval=useCallback(()=>{
    removalVersion.current++;restoreRemovalFocus.current=false;
  },[]);
  const cancel=useCallback(()=>{
    invalidateRemoval();
    if(approvalInput.current)approvalInput.current.value="";
    command.current?.abort();command.current=null;
    if(removalSending.current){
      removalSending.current=false;setLoaded(false);
      setError("Removal could not be confirmed. Refresh counters before trying again.");
    }
    if(approvalSending.current)setError("Assignment could not be confirmed. Refresh counters before trying again.");
    approvalSending.current=false;
    setApproval(null);setRemoval(null);setBusy(false);setSendingAssignment(false);
  },[invalidateRemoval]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)cancel();};
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("pagehide",cancel);
    return ()=>{
      command.current?.abort();invalidateRemoval();
      checkingRoster.current?.abort();checkingRoster.current=null;
      if(checkingTimer.current!==null)window.clearTimeout(checkingTimer.current);
      checkingTimer.current=null;
      document.removeEventListener("visibilitychange",hide);
      window.removeEventListener("pagehide",cancel);
    };
  },[cancel,invalidateRemoval]);
  useEffect(()=>{if(approval)approvalInput.current?.focus();},[approval]);
  useLayoutEffect(()=>{
    if(approval||busy||!restoreAssignmentFocus.current)return;
    restoreAssignmentFocus.current=false;
    const trigger=assignmentTrigger.current;
    if(trigger?.isConnected&&!trigger.disabled)trigger.focus();
    else counterHeading.current?.focus();
  },[approval,busy]);

  useLayoutEffect(()=>{
    if(removal){removalKeep.current?.focus();return;}
    if(!restoreRemovalFocus.current)return;
    restoreRemovalFocus.current=false;
    if(document.hidden)return;
    const trigger=removalTrigger.current;
    if(trigger?.isConnected&&!trigger.disabled)trigger.focus();
    else counterHeading.current?.focus();
  },[removal]);

  function closeRemoval(){
    restoreRemovalFocus.current=true;
    setRemoval(null);
  }

  function cancelReview(){
    restoreAssignmentFocus.current=true;
    cancel();
    setError("");
  }

  const revision=useRef(0);
  const invalidateRefresh=useCallback(()=>{revision.current++;},[]);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const current=++revision.current;
    const scope={sessionRef:session.session_id,tenant:tenant.id,signal};
    try{
      const [nextCounters,nextStaff]=await Promise.all([
        request<Counter[]>(apiBase,"/queue/counters",scope),
        request<CounterStaff[]>(apiBase,"/queue/counter-staff",scope),
      ]);
      if(signal?.aborted||current!==revision.current)return;
      setCounters(nextCounters);setStaff(nextStaff);setLoaded(true);
      setError("");
      setAwaitingRoster(false);
      return true;
    }catch(e){
      if(signal?.aborted||current!==revision.current)return;
      setCounters([]);setStaff([]);setLoaded(false);
      setError(e instanceof Error?e.message:"Counters could not be loaded.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      return false;
    }
  },[session.session_id,tenant.id,onExpired]);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>void refresh(controller.signal),0);
    return()=>{clearTimeout(timer);controller.abort();invalidateRefresh();};
  },[refresh,invalidateRefresh]);

  async function checkCurrentRoster(){
    if(checkingRoster.current||command.current||approval||removal)return;
    const controller=new AbortController();
    checkingRoster.current=controller;setChecking(true);setNotice("");setError("");
    const timer=window.setTimeout(()=>{
      if(checkingRoster.current!==controller)return;
      rosterTimedOut.current=true;
      checkingRoster.current=null;checkingTimer.current=null;
      invalidateRefresh();controller.abort();
      setCounters([]);setStaff([]);setLoaded(false);setChecking(false);
      setError("Counter refresh timed out. Changes stay paused. Select Refresh counters to try again.");
    },rosterTimeoutMs);
    checkingTimer.current=timer;
    try{
      if(await refresh(controller.signal)&&checkingRoster.current===controller){
        rosterTimedOut.current=false;
        setNotice("Counters and staff refreshed. Review the current lists before making changes.");
      }
    }finally{
      window.clearTimeout(timer);
      if(checkingRoster.current===controller){
        checkingRoster.current=null;checkingTimer.current=null;
        controller.abort();setChecking(false);
      }
    }
  }

  async function save(path:string,method:string,body:unknown,success:string,review?:Review){
    if(!loaded||rosterTimedOut.current||checkingRoster.current||command.current||approval)return false;
    const controller=new AbortController();
    command.current=controller;revision.current++;
    setBusy(true);setError("");setNotice("");
    try{
      await request(apiBase,path,{method,body,sessionRef:session.session_id,tenant:tenant.id,signal:controller.signal});
      if(controller.signal.aborted)return false;
      const refreshed=await refresh(controller.signal);
      if(controller.signal.aborted)return false;
      setAwaitingRoster(!refreshed);
      if(refreshed)setNotice(success);
      return true;
    }catch(e){
      if(controller.signal.aborted)return false;
      if(review&&tenant.role==="owner"&&!document.hidden&&e instanceof ApiFailure&&
        e.status===403&&e.code==="STAFF_STEP_UP_REQUIRED"){
        setApproval(review);
        return false;
      }
      setError(e instanceof Error?e.message:"Counter change failed.");
      if(e instanceof ApiFailure&&e.status===401)onExpired();
      return false;
    }finally{
      if(command.current===controller){command.current=null;setBusy(false);}
    }
  }

  async function approveAssignment(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!approval||!approvalInput.current||!loaded||command.current||tenant.role!=="owner")return;
    const code=approvalInput.current.value;
    approvalInput.current.value="";
    if(!/^[0-9]{6}$/.test(code)){setError("Enter a fresh six-digit authenticator code.");return;}
    const controller=new AbortController();
    command.current=controller;revision.current++;
    const scope={sessionRef:session.session_id,tenant:tenant.id,signal:controller.signal};
    const path=assignmentPath(approval.counterId,approval.member.user_id);
    let assigning=false;
    setBusy(true);setError("");setNotice("");
    try{
      const proof=await request<{grant:string;expires_at:string}>(apiBase,path+"/step-up",{...scope,method:"POST",body:{code}});
      if(controller.signal.aborted)return;
      if(!/^[A-Za-z0-9_-]{43}$/.test(proof?.grant??"")||!(Date.parse(proof?.expires_at)>Date.now())){
        setError("The approval was invalid or expired. Enter a fresh code.");return;
      }
      assigning=true;approvalSending.current=true;setSendingAssignment(true);
      await request(apiBase,path,{...scope,method:"PUT",body:{assigned:true},staffApproval:proof.grant});
      if(controller.signal.aborted)return;
      setApproval(null);
      const refreshed=await refresh(controller.signal);
      if(!controller.signal.aborted){
        setAwaitingRoster(!refreshed);
        if(refreshed)setNotice("Staff assigned.");
      }
    }catch(e){
      if(controller.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){setApproval(null);onExpired();return;}
      if(assigning){
        setApproval(null);await refresh(controller.signal);
        if(!controller.signal.aborted)setError("Assignment could not be confirmed. Check the counter before trying again.");
      }else setError(e instanceof ApiFailure&&e.status===403?"Approval denied. Check your authenticator and try a fresh code."
        :"Authenticator approval is unavailable. No assignment was submitted.");
    }finally{
      if(command.current===controller){command.current=null;approvalSending.current=false;setSendingAssignment(false);setBusy(false);}
    }
  }
  async function create(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget, data=new FormData(form);
    if(await save("/queue/counters","POST",{name:data.get("name"),service_id:data.get("service")},"Counter created."))form.reset();
  }
  function assign(counter:Counter,member:string,assigned:boolean){
    if(!member)return Promise.resolve(false);
    const person=assigned?staff.find(candidate=>candidate.user_id===member):undefined;
    return save(assignmentPath(counter.id,member),"PUT",{assigned},assigned?"Staff assigned.":"Assignment removed.",
      person?{counterId:counter.id,counterName:counter.name,member:person}:undefined);
  }
  const guidanceId=useId();
  const activeServices=services.filter(service=>service.active);
  const changesPaused=busy||checking||Boolean(approval)||Boolean(removal);
  return <section className="sq-section" id="service-counters">
    <div className={`sq-section-head ${styles.header}`}><div><p className="sq-kicker">Service floor</p><h2 ref={counterHeading} tabIndex={-1}>Service counters</h2></div>
      <button type="button" className="sq-outline" disabled={busy||Boolean(approval)||Boolean(removal)} aria-disabled={checking}
        onClick={()=>void checkCurrentRoster()}>Refresh counters</button>
    </div>
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {checking&&<p role="status">Refreshing counters and staff. Changes are paused until this check finishes.</p>}
    {notice&&<p role="status" className="sq-positive">{notice}</p>}
    {approval&&<form className="sq-panel sq-form" aria-label="Approve counter assignment" onSubmit={approveAssignment}
      onKeyDown={event=>{if(event.key==="Escape"&&!sendingAssignment){event.preventDefault();cancelReview();}}}>
      <h3>Confirm with your authenticator</h3>
      <p>{tenant.name} · {approval.counterName} · {staffLabel(approval.member)}</p>
      <label>Authenticator code<input ref={approvalInput} type="password" inputMode="numeric"
        pattern="[0-9]{6}" maxLength={6} autoComplete="off" required disabled={busy}/></label>
      <button className="sq-primary" disabled={busy}>{busy?"Verifying…":"Verify and assign staff"}</button>
      <button type="button" className="sq-outline" disabled={sendingAssignment} onClick={()=>{cancelReview();}}>Cancel assignment</button>
    </form>}
    {!loaded?(checking?null:<p role="status">{awaitingRoster?"The change was accepted, but the current counter list could not be loaded. Refresh counters to confirm it.":error?"Counter data unavailable.":"Loading counters."}</p>):<>
      <div className="sq-panel"><form className="sq-form" onSubmit={create}>
        <h3>Create a counter</h3>
        <label>Counter name<input name="name" required maxLength={60} disabled={changesPaused}/></label>
        <label>Counter service<select name="service" required disabled={changesPaused||!activeServices.length}><option value="">Choose service</option>
          {activeServices.map(service=><option key={service.id} value={service.id}>{service.name}</option>)}
        </select></label>
        {!activeServices.length&&<p id={guidanceId+"-service"} className={styles.setupGuidance}>No active services are listed. Check Configuration for services, then return here to create a counter.</p>}
        <button className="sq-primary" aria-describedby={!activeServices.length?guidanceId+"-service":undefined}
          disabled={changesPaused||!activeServices.length}>Create counter</button>
      </form></div>
      {!counters.length&&<p>No service counters have been created.</p>}
      <div className={`sq-list ${styles.roster}`}>{counters.map(counter=>{
        const candidates=staff.filter(member=>!counter.assigned_user_ids.includes(member.user_id));
        const noCandidateId=guidanceId+"-staff-"+counter.id;
        const counterService=services.find(service=>service.id===counter.service_id);
        return <article className="sq-panel" key={counter.id}>
          <div><h3>{counter.name}</h3><p>{counterService?counterService.name+(counterService.active?"":" · Inactive service"):"Service unavailable"}</p>
          {counter.assigned_user_ids.length===0?<p>No assigned staff.</p>:<ul>{counter.assigned_user_ids.map(id=>{
            const member=staff.find(candidate=>candidate.user_id===id);
            return <li key={id}>{member?staffLabel(member):id.slice(0,8)}{" "}
              <button type="button" className="sq-outline" disabled={changesPaused} aria-label={`Remove ${id.slice(0,8)} from ${counter.name}`}
                onClick={event=>{removalTrigger.current=event.currentTarget;setRemoval({counterId:counter.id,memberId:id});}}>Remove</button>
              {removal?.counterId===counter.id&&removal.memberId===id&&<div className={styles.removalReview} role="group" aria-label="Review counter assignment removal"
                onKeyDown={event=>{if(event.key==="Escape"&&!busy){event.preventDefault();closeRemoval();}}}>
                <p>Remove {member?staffLabel(member):id.slice(0,8)} from {counter.name}? Their business role stays the same.</p>
                <div className="sq-actions">
                  <button ref={removalKeep} type="button" className="sq-outline" disabled={busy} onClick={closeRemoval}>Keep assignment</button>
                  <button type="button" className="sq-outline" aria-disabled={busy} onClick={async event=>{
                    if(command.current||document.hidden)return;
                    const version=removalVersion.current;
                    const trigger=event.currentTarget;
                    removalSending.current=true;
                    const settled=await assign(counter,id,false);
                    if(version!==removalVersion.current||document.hidden)return;
                    removalSending.current=false;
                    if(!settled)setLoaded(false);
                    const focused=document.activeElement;
                    if(focused===trigger||focused===document.body)closeRemoval();
                    else setRemoval(null);
                  }}>Confirm removal</button>
                </div>
              </div>}
            </li>;
          })}</ul>}</div>
          <form className="sq-form" onSubmit={async event=>{
            event.preventDefault();
            const form=event.currentTarget;
            assignmentTrigger.current=form.querySelector<HTMLButtonElement>('button[type="submit"]');
            const member=String(new FormData(form).get("member")??"");
            if(await assign(counter,member,true))form.reset();
          }}>
            <label>Staff for {counter.name}<select name="member" required disabled={changesPaused||!candidates.length}>
              <option value="">Choose active staff</option>
              {candidates.map(member=><option key={member.user_id} value={member.user_id}>{staffLabel(member)}</option>)}
            </select></label>
            {!candidates.length&&<p id={noCandidateId} className={styles.setupGuidance}>{staff.length
              ?"Everyone in the loaded staff list is already assigned to this counter."
              :tenant.role==="owner"
                ?"No eligible active staff are listed. Check Staff access, then refresh counters."
                :"No eligible active staff are listed. Ask a business owner to check Staff access, then refresh counters."}</p>}
            <button type="submit" className="sq-primary" aria-describedby={!candidates.length?noCandidateId:undefined}
              disabled={changesPaused||!candidates.length}>Assign staff</button>
          </form>
        </article>;
      })}</div>
      <p>Assignments give staff access to this counter without changing their business role.</p>
    </>}
  </section>;
}
