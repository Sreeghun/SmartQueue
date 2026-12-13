"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiBase, ApiFailure, formatTime, request, tokenLabel } from "../../lib/schedule-api";
import type { Booking, Professional, Session } from "../../lib/schedule-api";
import { estimatedFinishCutoff } from "../../../../packages/schedule-client/finish-filter";
import { DisruptionProposalStatus } from "./disruption-proposal-status";
import { RecoveryOptionsAction } from "./recovery-options";
import { ProposalDialog } from "./reschedule-proposal";
import type { RecoveryProposalSelection } from "./recovery-proposal-selection";
import { timeBand } from "./calendar-grid-model";
import { activeLocations } from "./slot-assignment";
import styles from "./disruption-tracker.module.css";

const endpoint = "/schedule/disruptions";
const reasons = {branch_closure:"Branch closure", staff_absence:"Staff absence", equipment_failure:"Equipment failure"};
type Cause = keyof typeof reasons;
type Location = {id:string; name:string};
type Draft = {cause:Cause; branch_id:string|null; professional_id:string|null; resource_id:string|null;
  start_at:string; end_at:string; blocks_appointments:boolean};
type Incident = Draft & {id:string; subject_label:string; resolved_at:string|null};
type Page = {items:Incident[]; has_more:boolean};
type Impact = {appointments:{booking_id:string; token_number?:number; starts_at:string; ends_at:string}[]; has_more:boolean};
const pageSize = 20;
function businessMoment(value:string,timezone:string){
  if(!Number.isFinite(Date.parse(value)))return "Date and time unavailable";
  const date=new Intl.DateTimeFormat("en-GB",{dateStyle:"long",timeZone:timezone}).format(new Date(value));
  return `${date} · ${timeBand(value,timezone)}`;
}

export function DisruptionTracker({tenant,session,timezone,canManage,professionals,bookings,onExpired}:{
  tenant:string; session:Session; timezone:string; canManage:boolean; professionals:Professional[];
  bookings:Booking[]; onExpired:()=>void;
}){
  const sessionRef=session.session_id;
  const [recovery,setRecovery]=useState<{incident:Incident;booking:Booking}|null>(null);
  const [proposal,setProposal]=useState<RecoveryProposalSelection|null>(null);
  const [open,setOpen] = useState(false);
  const [cause,setCause] = useState<Cause>("branch_closure");
  const [branch,setBranch] = useState("");
  const [branches,setBranches] = useState<Location[]>([]);
  const [resources,setResources] = useState<{branch:string;revision:number;items:Location[]}|null>(null);
  const [resourceId,setResourceId] = useState("");
  const [resourceReload,setResourceReload] = useState(0);
  const [resourceError,setResourceError] = useState("");
  const [resourceRetrying,setResourceRetrying] = useState(false);
  const retryControl=useRef<HTMLButtonElement>(null);
  const equipmentControl=useRef<HTMLSelectElement>(null);
  const retryFocus=useRef(false);
  const exactResources=resources?.branch===branch&&resources.revision===resourceReload?resources.items:null;
  const selectedResource=exactResources?.find(row=>row.id===resourceId);
  const emptyEquipment=exactResources?.length===0;
  const emptyEquipmentHelp=useId();
  const [snapshot,setSnapshot] = useState<Page|null>(null);
  const [includeResolved,setIncludeResolved] = useState(false);
  const [offset,setOffset] = useState(0);
  const [reload,setReload] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [inventoryError,setInventoryError] = useState("");
  const [notice,setNotice] = useState("");
  const [impact,setImpact] = useState<{id:string;offset:number;result:Impact}|null>(null);
  const [resolve,setResolve] = useState("");
  const resolutionTrigger=useRef<HTMLButtonElement|null>(null);
  const keepOpen=useRef<HTMLButtonElement>(null);
  function dismissResolution(){
    setResolve("");
    resolutionTrigger.current?.focus();
  }
  useEffect(()=>{if(resolve)keepOpen.current?.focus();},[resolve]);
  const action = useRef<AbortController|null>(null);
  const draft = useRef<{signature:string;id:string}|null>(null);
  const expire = useEffectEvent(()=>onExpired());
  const opts = {tenant,sessionRef};

  useEffect(()=>()=>action.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl = new AbortController();
    void request<Page>(apiBase,endpoint+"?include_resolved="+includeResolved+"&offset="+offset+"&limit="+pageSize,
      {tenant,sessionRef,signal:ctrl.signal}).then(result=>{
      if(!ctrl.signal.aborted)setSnapshot(result);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)expire();
      else setError(e instanceof Error?e.message:"Disruptions could not be loaded.");
    });
    return ()=>ctrl.abort();
  },[open,includeResolved,offset,reload,tenant,sessionRef]);
  useEffect(()=>{
    if(!open||!canManage)return;
    const ctrl = new AbortController();
    void activeLocations("/branches?limit=100",sessionRef,tenant,ctrl.signal).then(items=>{
      if(!ctrl.signal.aborted)setBranches(items);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401)expire();
      else setInventoryError("Branches could not be loaded.");
    });
    return ()=>ctrl.abort();
  },[open,canManage,tenant,sessionRef,reload]);
  useEffect(()=>{
    if(!open||!canManage||cause!=="equipment_failure"||!branch)return;
    const ctrl = new AbortController();
    void activeLocations("/resources?limit=100&branch_id="+encodeURIComponent(branch),sessionRef,tenant,ctrl.signal)
      .then(items=>{
        if(ctrl.signal.aborted)return;
        retryFocus.current=!!retryControl.current&&retryControl.current===document.activeElement;
        setResources({branch,revision:resourceReload,items});setResourceError("");setResourceRetrying(false);
      })
      .catch(e=>{
        if(ctrl.signal.aborted)return;
        if(e instanceof ApiFailure&&e.status===401)expire();
        else {setResourceError("Equipment could not be loaded for this branch.");setResourceRetrying(false);}
      });
    return ()=>ctrl.abort();
  },[open,canManage,cause,branch,tenant,sessionRef,resourceReload]);
  useEffect(()=>{
    if(!resources||!retryFocus.current)return;
    retryFocus.current=false;
    if(resources.items.length&&(document.activeElement===document.body||document.activeElement===retryControl.current))
      equipmentControl.current?.focus();
  },[resources]);

  function clearEquipment(){
    setResources(null);setResourceId("");setResourceError("");setResourceRetrying(false);setResourceReload(n=>n+1);
  }

  function refresh(){
    clearEquipment();
    setRecovery(null);setProposal(null);setSnapshot(null);setError("");setInventoryError("");setImpact(null);setResolve("");setReload(n=>n+1);
  }
  async function perform(operation:string,callback:(signal:AbortSignal)=>Promise<void>){
    if(action.current)return;
    const ctrl = new AbortController();
    action.current=ctrl;setBusy(true);setError("");setNotice("");
    try{await callback(ctrl.signal);}
    catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(e instanceof Error?e.message:operation+" failed.");
    }finally{
      if(action.current===ctrl)action.current=null;
      if(!ctrl.signal.aborted)setBusy(false);
    }
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canManage)return;
    const form=event.currentTarget;
    const fields=new FormData(form);
    const toInstant=(name:string)=>{
      const value=String(fields.get(name)??"");
      if(value.length!==16)return null;
      return estimatedFinishCutoff(value.slice(0,10),value.slice(11),timezone);
    };
    const start=toInstant("start"),end=toInstant("end");
    if(start===null||end===null||end<=start||end-start>7*86400000){
      setError("Choose unambiguous business-local times, in order and at most seven days apart.");return;
    }
    const resource=String(fields.get("resource")??"");
    const professional=String(fields.get("professional")??"");
    if((cause==="staff_absence"&&!professional)||(cause!=="staff_absence"&&!branch)
      ||(cause==="equipment_failure"&&(!selectedResource||resource!==selectedResource.id)))return;
    const body:Draft={cause,branch_id:cause==="staff_absence"?null:branch,
      professional_id:cause==="staff_absence"?professional:null,resource_id:cause==="equipment_failure"?resource:null,
      start_at:new Date(start).toISOString(),end_at:new Date(end).toISOString(),
      blocks_appointments:fields.get("blocks_appointments")==="on"};
    const signature=JSON.stringify(body);
    const ref=draft.current?.signature===signature?draft.current.id:crypto.randomUUID();
    draft.current={id:ref,signature};
    await perform("Recording the disruption",async signal=>{
      const item=await request<Incident>(apiBase,endpoint+"/"+ref,{...opts,method:"PUT",body,signal});
      if(signal.aborted)return;
      if(item.id!==ref)throw new Error("The returned disruption did not match this request.");
      draft.current=null;form.reset();setBranch("");setCause("branch_closure");setOffset(0);refresh();
      setNotice(body.blocks_appointments
        ? "Disruption recorded. New appointments are blocked for the affected times."
        : "Disruption recorded. No appointments or availability changed.");
    });
  }
  async function showImpact(id:string,page=0){
    setRecovery(null);setProposal(null);setImpact(null);setResolve("");
    await perform("Loading affected appointments",async signal=>{
      const result=await request<Impact>(apiBase,endpoint+"/"+encodeURIComponent(id)+"/impact?offset="+page
        +"&limit="+pageSize,{...opts,signal});
      if(!signal.aborted)setImpact({id,offset:page,result});
    });
  }
  async function reviewIncident(item:Incident,row:Impact["appointments"][number]){
    const ref=row.token_number??bookings.find(booking=>booking.id===row.booking_id)?.token_number;
    if(!session.can_use_operations||item.resolved_at||!Number.isSafeInteger(ref)||!ref||ref<1)return;
    setRecovery(null);setProposal(null);
    await perform("Loading the affected booking",async signal=>{
      const result=await request<Booking[]>(apiBase,"/schedule/reception-bookings?token_number="+ref,{...opts,signal});
      if(signal.aborted)return;
      const booking=result.length===1?result[0]:null;
      if(!booking||booking.id!==row.booking_id||booking.token_number!==ref||booking.slot.tenant_id!==tenant||
        booking.status!=="confirmed"||booking.source!=="self"||booking.slot.allocation!=="appointment"||
        Date.parse(booking.slot.starts_at)!==Date.parse(row.starts_at)||!(Date.parse(booking.slot.starts_at)>Date.now())){
        throw new Error("This booking changed or cannot receive a proposal. Refresh the affected appointments.");
      }
      setRecovery({incident:item,booking});
    });
  }
  async function complete(id:string){
    if(!canManage||resolve!==id)return;
    await perform("Resolving the disruption",async signal=>{
      const item=await request<Incident>(apiBase,endpoint+"/"+encodeURIComponent(id)+"/resolve",
        {...opts,method:"PUT",signal});
      if(signal.aborted)return;
      if(item.id!==id||!item.resolved_at)throw new Error("The disruption could not be confirmed as resolved.");
      setOffset(0);refresh();setNotice("Disruption marked resolved. No appointments changed.");
    });
  }
  return <details className={`sq-panel wf-config-card ${styles.card}`} onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open){retryFocus.current=false;clearEquipment();setRecovery(null);setProposal(null);}}}>
    <summary>Disruption tracker</summary>
    <p>Log a branch closure, staff absence, or equipment failure. Recording alone does not block availability. Existing appointments and walk-ins are not changed.</p>
    {open&&<>
      {canManage&&<form className="sq-form" onSubmit={event=>void save(event)}>
        <fieldset disabled={busy}>
          <legend>Record a disruption · {timezone}</legend>
          <div className="wf-form-grid">
            <label>Disruption reason<select value={cause} onChange={event=>{
              setCause(event.target.value as Cause);setBranch("");setInventoryError("");retryFocus.current=false;clearEquipment();
            }}>{Object.entries(reasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
            {cause==="staff_absence"?<label>Professional<select name="professional" required defaultValue="">
              <option value="">Choose a professional</option>{professionals.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>:<label>Branch<select required value={branch} onChange={event=>{
              setBranch(event.target.value);setInventoryError("");retryFocus.current=false;clearEquipment();
            }}><option value="">Choose a branch</option>{branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
            {cause==="equipment_failure"&&<div className={styles.equipment}>
              <label>Equipment<select ref={equipmentControl} name="resource" required
                aria-describedby={emptyEquipment?emptyEquipmentHelp:undefined}
                disabled={!branch||!exactResources||emptyEquipment} value={resourceId} onChange={event=>setResourceId(event.target.value)}>
                <option value="">Choose equipment</option>
                {exactResources?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
              </select></label>
              {branch&&(resourceError||emptyEquipment||resourceRetrying)?<>
                {resourceRetrying?<p role="status">Checking equipment for this branch.</p>:
                  resourceError?<p role="alert" className="sq-error">{resourceError}</p>:
                  <p id={emptyEquipmentHelp} role="status">No active equipment is listed for this branch. Choose another branch, or update equipment in Locations and recheck.</p>}
                <button type="button" ref={retryControl} className="sq-outline" aria-disabled={resourceRetrying} onClick={()=>{
                  if(resourceRetrying)return;
                  setResourceId("");setResourceRetrying(true);setResourceReload(n=>n+1);
                }}>{resourceError?"Retry equipment":"Recheck equipment inventory"}</button>
              </>:branch&&!exactResources?<p role="status">Loading equipment for this branch.</p>:null}
            </div>}
            <label>Disruption start<input name="start" type="datetime-local" required/></label>
            <label>Disruption end<input name="end" type="datetime-local" required/></label>
          </div>
          <label><input name="blocks_appointments" type="checkbox"/> Block new appointments during this disruption</label>
        </fieldset>
        <button className="sq-primary" disabled={busy||(cause==="equipment_failure"&&!selectedResource)}>Record disruption</button>
      </form>}
      <div className="sq-section-head"><h3>Tracked disruptions</h3>
        <button type="button" className="sq-outline" disabled={busy} onClick={refresh}>Refresh disruptions</button></div>
      <label><input type="checkbox" checked={includeResolved} disabled={busy} onChange={event=>{
        setIncludeResolved(event.target.checked);setOffset(0);setSnapshot(null);setImpact(null);setResolve("");
      }}/> Include resolved disruptions</label>
      {!snapshot&&!error&&<p role="status">Loading disruptions.</p>}
      {snapshot?.items.length===0&&<p>No disruptions on this page.</p>}
      {!!snapshot?.items.length&&<ul className={`sq-list ${styles.trackedList}`}>{snapshot.items.map(item=><li key={item.id}>
        <strong>{reasons[item.cause]}{item.resolved_at?" · Resolved":""}</strong>
        <p>{item.blocks_appointments&&!item.resolved_at?"Blocks new appointments in this window":"Not blocking new appointments"}</p>
        <p>{item.subject_label} · {formatTime(item.start_at,timezone)} to {formatTime(item.end_at,timezone)}</p>
        <button type="button" className="sq-outline" disabled={busy} onClick={()=>void showImpact(item.id)}>View affected appointments</button>
        <DisruptionProposalStatus incident={item.id} tenant={tenant} sessionRef={sessionRef} timezone={timezone} onExpired={onExpired}/>
        {canManage&&!item.resolved_at&&<button type="button" className="sq-outline" disabled={busy}
          onClick={event=>{resolutionTrigger.current=event.currentTarget;setResolve(item.id);setImpact(null);}}>Mark resolved</button>}
        {resolve===item.id&&<div className={styles.resolution} role="group" aria-label="Review disruption resolution"
          onKeyDown={event=>{if(event.key==="Escape"&&!busy){event.preventDefault();dismissResolution();}}}>
          <p><strong>{reasons[item.cause]} · {item.subject_label}</strong></p>
          <p>Start: {businessMoment(item.start_at,timezone)}</p>
          <p>End: {businessMoment(item.end_at,timezone)} ({timezone})</p>
          <p>{item.blocks_appointments
            ?"Resolving lifts this disruption’s block on new appointments. Other availability rules still apply."
            :"This disruption is not blocking new appointments. Resolving only closes the incident."} Existing bookings won’t change.</p>
          <div className="sq-actions">
            <button ref={keepOpen} type="button" className="sq-outline" disabled={busy} onClick={dismissResolution}>Keep open</button>
            <button type="button" className="sq-primary" disabled={busy} onClick={()=>void complete(item.id)}>Confirm resolution</button>
          </div></div>}
        {impact?.id===item.id&&<div aria-label="Affected appointments" role="region">
          <p>Current confirmed appointments overlapping this incident. Review each booking separately before proposing a change.</p>
          {!impact.result.appointments.length?<p>No confirmed appointments on this page.</p>:<ul>
            {impact.result.appointments.map(row=>{
              const booking=bookings.find(b=>b.id===row.booking_id);
              const ref=row.token_number??booking?.token_number;
              return <li key={row.booking_id}><strong>{ref?tokenLabel(ref):"Booking "+row.booking_id}</strong> · {formatTime(row.starts_at,timezone)}
                {!item.resolved_at&&ref&&<button type="button" className="sq-outline" disabled={busy||Boolean(proposal)}
                  onClick={()=>void reviewIncident(item,row)}>Review recovery for {tokenLabel(ref)}</button>}
              </li>;
            })}
          </ul>}
          {impact.offset>0&&<button type="button" className="sq-outline" disabled={busy}
            onClick={()=>void showImpact(item.id,impact.offset-pageSize)}>Previous appointments</button>}
          {impact.result.has_more&&impact.offset<10000&&<button type="button" className="sq-outline" disabled={busy}
            onClick={()=>void showImpact(item.id,impact.offset+pageSize)}>More appointments</button>}
        </div>}
      </li>)}</ul>}
      {offset>0&&<button type="button" className="sq-outline" disabled={busy}
        onClick={()=>{setOffset(offset-pageSize);setSnapshot(null);setImpact(null);setResolve("");}}>Previous disruptions</button>}
      {snapshot?.has_more&&offset<10000&&<button type="button" className="sq-outline" disabled={busy}
        onClick={()=>{setOffset(offset+pageSize);setSnapshot(null);setImpact(null);setResolve("");}}>More disruptions</button>}
      {recovery&&!proposal&&<RecoveryOptionsAction key={recovery.incident.id+":"+recovery.booking.id+":"+recovery.booking.version}
        booking={recovery.booking} tenant={tenant} timezone={timezone} session={session} onExpired={onExpired}
        incident={recovery.incident} openOnMount onReview={selection=>{
          if(selection.incidentId!==recovery.incident.id||selection.bookingId!==recovery.booking.id||
            selection.bookingVersion!==recovery.booking.version||selection.tenant!==tenant||
            selection.sessionRef!==sessionRef||!(selection.expiresAt>Date.now()))return false;
          setProposal(selection);return true;
        }}/>}
      {recovery&&proposal&&<ProposalDialog booking={recovery.booking} tenant={tenant} session={session}
        disabled={busy} recovery={proposal} onExpired={onExpired} onClose={()=>{setRecovery(null);setProposal(null);}}
        onSent={()=>{setRecovery(null);setProposal(null);setNotice("Proposal sent. The original booking stays confirmed until the customer accepts.");}}/>}
      {(error||inventoryError)&&<p role="alert" className="sq-error">{error||inventoryError}</p>}
      {notice&&<p role="status">{notice}</p>}
    </>}
  </details>;
}
