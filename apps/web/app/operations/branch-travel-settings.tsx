"use client";

import {useEffect,useEffectEvent,useId,useRef,useState} from "react";
import {ApiFailure,apiBase,request} from "../../lib/schedule-api";
import type {Session,Tenant} from "../../lib/schedule-api";

type Branch={id:string;name:string;active:boolean;version:number};
type State="active"|"disabled"|"branch_inactive"|"needs_reconfirmation";
type Route={origin_branch_id:string;destination_branch_id:string;minutes:number;enabled:boolean;version:number;origin_branch_version:number;destination_branch_version:number;state:State};
type BranchPage={items:Branch[];next_cursor:string|null};
type RoutePage={items:Route[];next_destination:string|null};
type Draft={minutes:string;enabled:boolean};
type Proposal={minutes:number;enabled:boolean;expected_version:number;expected_origin_branch_version:number;expected_destination_branch_version:number};
type Props={tenant:Tenant;session:Session;onExpired:()=>void};

const labels:Record<State,string>={
  active:"Confirmed",disabled:"Disabled",branch_inactive:"Branch inactive",needs_reconfirmation:"Needs reconfirmation",
};
const direction="/branch-travel/";
const maxPages=10;
const idPath=encodeURIComponent;

export function BranchTravelSettings(props:Props){
  if(props.tenant.status!=="active"||!["owner","manager"].includes(props.tenant.role))return null;
  return <TravelPanel key={props.tenant.id+":"+props.session.session_id+":"+props.tenant.role} {...props}/>;
}

function TravelPanel({tenant,session,onExpired}:Props){
  const title=useId();
  const [expanded,setExpanded]=useState(false);
  const [branches,setBranches]=useState<Branch[]|null>(null);
  const [origin,setOrigin]=useState("");
  const [destination,setDestination]=useState("");
  const [route,setRoute]=useState<Route|null|undefined>(undefined);
  const [revision,setRevision]=useState(0);
  const [draft,setDraft]=useState<Draft>({minutes:"",enabled:true});
  const [check,setCheck]=useState<Proposal|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [saving,setSaving]=useState(false);
  const write=useRef<AbortController|null>(null);
  const refreshButton=useRef<HTMLButtonElement>(null);
  const reviewButton=useRef<HTMLButtonElement>(null);
  const reviewPanel=useRef<HTMLDivElement>(null);
  const resultNotice=useRef<HTMLParagraphElement>(null);
  const pendingFocus=useRef<"review"|"refresh"|"result"|null>(null);
  const expire=useEffectEvent(()=>onExpired());
  const tenantId=tenant.id, sessionRef=session.session_id;
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    if(!expanded||saving)return;
    const next=pendingFocus.current;
    pendingFocus.current=null;
    if(check)reviewPanel.current?.focus();
    else if(next==="review")reviewButton.current?.focus();
    else if(next==="refresh")refreshButton.current?.focus();
    else if(next==="result")resultNotice.current?.focus();
  },[check,expanded,saving]);

  useEffect(()=>{
    if(!expanded)return;
    const ctrl=new AbortController();
    void (async()=>{
      const items=new Map<string,Branch>();
      let cursor:string|null=null;
      for(let pageNumber=0;pageNumber<maxPages;pageNumber++){
        const params=new URLSearchParams({limit:"100"});
        if(cursor)params.set("cursor",cursor);
        const page:BranchPage=await request(apiBase,"/branches?"+params,{tenant:tenantId,sessionRef,signal:ctrl.signal});
        if(ctrl.signal.aborted)return;
        page.items.forEach(branch=>items.set(branch.id,branch));
        if(!page.next_cursor){setBranches(Array.from(items.values()).sort((a,b)=>a.name.localeCompare(b.name)));return;}
        if(cursor===page.next_cursor)break;
        cursor=page.next_cursor;
      }
      throw new Error("Too many branches to verify current inventory.");
    })().catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      setError("Branches could not be verified. Refresh branch travel before editing.");
    });
    return()=>ctrl.abort();
  },[expanded,tenantId,sessionRef,revision]);

  useEffect(()=>{
    if(!expanded||!branches||!origin||!destination)return;
    const ctrl=new AbortController();
    void (async()=>{
      let after:string|null=null;
      for(let pageNumber=0;pageNumber<maxPages;pageNumber++){
        const params=new URLSearchParams({limit:"100"});
        if(after)params.set("after_destination",after);
        const page:RoutePage=await request(apiBase,direction+idPath(origin)+"?"+params,{tenant:tenantId,sessionRef,signal:ctrl.signal});
        if(ctrl.signal.aborted)return;
        const found=page.items.find(item=>item.origin_branch_id===origin&&item.destination_branch_id===destination);
        if(found||!page.next_destination||page.next_destination.toLowerCase()>destination.toLowerCase()){
          setRoute(found??null);
          setDraft(found?{minutes:String(found.minutes),enabled:found.enabled}:{minutes:"",enabled:true});
          return;
        }
        if(after===page.next_destination)break;
        after=page.next_destination;
      }
      throw new Error("Too many directions to verify this route.");
    })().catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expire();return;}
      setError("The direction could not be verified. Refresh branch travel before editing.");
    });
    return()=>ctrl.abort();
  },[expanded,branches,origin,destination,tenantId,sessionRef]);

  const from=branches?.find(x=>x.id===origin);
  const to=branches?.find(x=>x.id===destination);
  const matchesVersions=Boolean(from&&to&&(!route||(route.origin_branch_version===from.version&&route.destination_branch_version===to.version)));
  const editable=Boolean(from?.active&&to?.active&&route!==undefined&&matchesVersions&&!error);
  const minutes=/^\d{1,4}$/.test(draft.minutes)?Number(draft.minutes):NaN;
  const valid=Number.isInteger(minutes)&&minutes>=0&&minutes<=1440;
  const changed=!route||route.minutes!==minutes||route.enabled!==draft.enabled||route.state==="needs_reconfirmation";

  function resetDirection(){
    setDraft({minutes:"",enabled:true});setRoute(undefined);setCheck(null);setNotice("");setError("");
  }
  function refresh(){
    resetDirection();setBranches(null);setRevision(n=>n+1);
  }

  async function save(){
    if(!check||!editable||write.current||!from||!to)return;
    if((route?.version??0)!==check.expected_version||from.version!==check.expected_origin_branch_version||to.version!==check.expected_destination_branch_version)return;
    const ctrl=new AbortController();
    write.current=ctrl;setSaving(true);setError("");setNotice("");
    try{
      const result=await request<Route>(apiBase,direction+idPath(from.id)+"/"+idPath(to.id),{tenant:tenantId,sessionRef,signal:ctrl.signal,method:"PUT",body:check});
      if(ctrl.signal.aborted)return;
      if(result.origin_branch_id!==from.id||result.destination_branch_id!==to.id||result.origin_branch_version!==from.version||result.destination_branch_version!==to.version)
        throw new Error("Unexpected version from server.");
      if(document.activeElement===document.body||reviewPanel.current?.contains(document.activeElement))pendingFocus.current="result";
      setRoute(result);setDraft({minutes:String(result.minutes),enabled:result.enabled});setCheck(null);
      setNotice(result.enabled?"Travel direction confirmed. Existing bookings are unchanged.":"Travel direction disabled. Existing bookings are unchanged.");
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(document.activeElement===document.body||reviewPanel.current?.contains(document.activeElement))pendingFocus.current="refresh";
      resetDirection();setBranches(null);
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(e instanceof ApiFailure&&e.status===409
        ?"The direction or a branch changed. Refresh branch travel, then review and confirm again."
        :"The change could not be confirmed. Refresh branch travel before trying again.");
    }finally{
      if(write.current===ctrl)write.current=null;
      if(!ctrl.signal.aborted)setSaving(false);
    }
  }

  return <details className="sq-panel wf-config-card" onToggle={event=>{
    const next=event.currentTarget.open;
    if(!next){pendingFocus.current=null;write.current?.abort();setSaving(false);resetDirection();setBranches(null);}
    setExpanded(next);
  }}>
    <summary>Branch travel settings</summary>
    {expanded&&<section aria-labelledby={title}>
      <h3 id={title}>Directed branch travel</h3>
      <p>Configure one direction at a time. Saving A to B does not change B to A. Saving or disabling a direction does not move any existing bookings. Group booking checks the confirmed travel time between branches for each attendee.</p>
      <button ref={refreshButton} className="sq-outline" type="button" disabled={saving} onClick={refresh}>Refresh branch travel</button>
      {!branches&&!error&&<p role="status">Checking branch inventory.</p>}
      {branches&&branches.length<2&&<p role="status">Add two branches in Locations before setting travel times.</p>}
      {branches&&branches.length>=2&&<form className="sq-form" onSubmit={e=>{
        e.preventDefault();
        if(!editable||!from||!to||!valid||!changed||saving)return;
        setCheck({minutes,enabled:draft.enabled,expected_version:route?.version??0,expected_origin_branch_version:from.version,
          expected_destination_branch_version:to.version});
      }}>
        <div className="wf-form-grid">
          <label>Origin branch<select value={origin} disabled={saving} onChange={e=>{
            const next=e.target.value;if(next===destination)setDestination("");setOrigin(next);resetDirection();
          }}><option value="">Choose origin</option>{branches.map(row=><option key={row.id} value={row.id}>{row.name}{row.active?"":" (archived)"}</option>)}</select></label>
          <label>Destination branch<select value={destination} disabled={!origin||saving} onChange={e=>{setDestination(e.target.value);resetDirection();}}>
            <option value="">Choose destination</option>{branches.filter(row=>row.id!==origin).map(row=><option key={row.id} value={row.id}>{row.name}{row.active?"":" (archived)"}</option>)}
          </select></label>
        </div>
        {from&&to&&<>
          {!from.active||!to.active?<p role="status">Archived branches are read-only. Both branches must be active before saving.</p>:null}
          {route===undefined&&!error&&<p role="status">Checking this direction.</p>}
          {route===null&&<p>No travel time configured for this direction. Missing routes are not usable.</p>}
          {route&&<p>Saved direction: {route.minutes} minutes · {labels[route.state]}</p>}
          {route&&!matchesVersions&&<p role="alert">Branch versions differ from the listing. Refresh branch travel before reviewing changes.</p>}
          {route?.state==="needs_reconfirmation"&&<p>A branch changed since this direction was confirmed. Review the current travel time before reconfirming.</p>}
          <label>Travel minutes (0–1440)<input type="number" required min={0} max={1440} step={1} value={draft.minutes} disabled={!editable||saving||Boolean(check)}
            onChange={e=>setDraft({...draft,minutes:e.target.value})}/></label>
          {route&&<label className="sq-check"><input type="checkbox" checked={draft.enabled} disabled={!editable||saving||Boolean(check)}
            onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> Enable this direction</label>}
          <button ref={reviewButton} className="sq-outline" type="submit" disabled={!editable||!valid||!changed||saving||Boolean(check)}>
            {route?.state==="needs_reconfirmation"&&draft.enabled?"Review reconfirmation":"Review travel change"}
          </button>
        </>}
      </form>}
      {check&&from&&to&&<div ref={reviewPanel} tabIndex={-1} className="sq-panel" role="group" aria-label="Confirm directed travel change" aria-describedby={title+"-review"}>
        <p id={title+"-review"}>{check.enabled?`Confirm ${check.minutes} minutes from ${from.name} to ${to.name}?`:`Disable travel from ${from.name} to ${to.name}?`} Existing bookings will not move.</p>
        <div className="sq-actions"><button type="button" className="sq-primary" disabled={saving||!editable} onClick={()=>void save()}>{saving?"Saving…":"Confirm travel change"}</button>
          <button type="button" className="sq-outline" disabled={saving} onClick={()=>{pendingFocus.current="review";setCheck(null);}}>Cancel travel change</button></div>
      </div>}
      {error&&<p role="alert" className="sq-error">{error}</p>}
      {notice&&<p ref={resultNotice} tabIndex={-1} role="status" className="sq-positive">{notice}</p>}
    </section>}
  </details>;
}
