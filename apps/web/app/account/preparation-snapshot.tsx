import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";
import styles from "./account.module.css";

const labels={
  business_basics:"Business basics",
  operating_hours:"Operating hours",
  services:"Services",
  staff_setup:"Staff setup",
} as const;
type Step=keyof typeof labels;
const steps=Object.keys(labels) as Step[];
type Snapshot={revision:number;completed:Step[]};
type View={kind:"closed"|"unavailable"}|{kind:"loading";retry:boolean}|
  {kind:"ready";saved:Snapshot;chosen:Step[];notice:string}|
  {kind:"saving";chosen:Step[]}|
  {kind:"reload";notice:string};

function validate(value:unknown,id:string):Snapshot|null{
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const row=value as Record<string,unknown>;
  if(Object.keys(row).length!==3||row.application_id!==id||
    typeof row.revision!=="number"||!Number.isSafeInteger(row.revision)||row.revision<1||
    !Array.isArray(row.completed_steps)||row.completed_steps.length>steps.length)return null;
  const checked:Step[]=[];
  for(const step of row.completed_steps as unknown[]){
    if(typeof step!=="string"||!steps.includes(step as Step)||checked.includes(step as Step))return null;
    checked.push(step as Step);
  }
  return {revision:row.revision,completed:steps.filter(step=>checked.includes(step))};
}
const matches=(a:Step[],b:Step[])=>a.length===b.length&&a.every(step=>b.includes(step));

export function PreparationSnapshot({id,sessionRef,onExpired}:{id:string;sessionRef:string;onExpired:(ref:string)=>void}){
  const panelId=useId();
  const [view,setView]=useState<View>({kind:"closed"});
  const active=useRef<AbortController|null>(null);
  const toggle=useRef<HTMLButtonElement|null>(null);
  const saveButton=useRef<HTMLButtonElement|null>(null);
  const retryButton=useRef<HTMLButtonElement|null>(null);
  const reloadButton=useRef<HTMLButtonElement|null>(null);
  const rescueFocus=useRef(false);
  const stepInputs=useRef<Partial<Record<Step,HTMLInputElement>>>({});
  const path=`/business-applications/${encodeURIComponent(id)}/preparation-draft`;
  useEffect(()=>{
    const hide=()=>{
      active.current?.abort();
      active.current=null;
      rescueFocus.current=false;
      setView({kind:"closed"});
    };
    const visibility=()=>{if(document.visibilityState!=="visible")hide();};
    window.addEventListener("pagehide",hide);
    document.addEventListener("visibilitychange",visibility);
    return()=>{
      window.removeEventListener("pagehide",hide);
      document.removeEventListener("visibilitychange",visibility);
      active.current?.abort();
      active.current=null;
    };
  },[]);
  useEffect(()=>{
    if(view.kind==="reload"&&rescueFocus.current){
      rescueFocus.current=false;
      reloadButton.current?.focus();
    }
  },[view.kind]);

  async function load(retry=false){
    if(active.current||document.visibilityState!=="visible")return;
    const controller=new AbortController();
    active.current=controller;
    setView({kind:"loading",retry});
    const timer=window.setTimeout(()=>controller.abort(),12000);
    try{
      const reply=await request<unknown>(apiBase,path,{sessionRef,signal:controller.signal});
      if(active.current!==controller||document.visibilityState!=="visible")return;
      const saved=validate(reply,id);
      if(saved&&retry&&document.activeElement===retryButton.current)toggle.current?.focus();
      setView(saved?{kind:"ready",saved,chosen:saved.completed,notice:""}:{kind:"unavailable"});
    }catch(error){
      if(active.current!==controller||document.visibilityState!=="visible")return;
      if(error instanceof ApiFailure&&error.status===401)onExpired(sessionRef);
      setView({kind:"unavailable"});
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  }

  function open(){
    if(view.kind!=="closed"){
      active.current?.abort();
      active.current=null;
      setView({kind:"closed"});
      return;
    }
    void load();
  }

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(view.kind!=="ready"||active.current||document.visibilityState!=="visible"||
      view.saved.revision>=Number.MAX_SAFE_INTEGER||matches(view.saved.completed,view.chosen))return;
    const {saved,chosen}=view;
    const controller=new AbortController();
    active.current=controller;
    setView({kind:"saving",chosen});
    const timer=window.setTimeout(()=>controller.abort(),12000);
    const requireReload=(notice:string)=>{
      rescueFocus.current=document.activeElement===saveButton.current;
      setView({kind:"reload",notice});
    };
    try{
      const reply=await request<unknown>(apiBase,path,{method:"PUT",sessionRef,signal:controller.signal,
        body:{expected_revision:saved.revision,completed_steps:chosen}});
      if(active.current!==controller||document.visibilityState!=="visible")return;
      const updated=validate(reply,id);
      if(!updated||updated.revision!==saved.revision+1||!matches(updated.completed,chosen)){
        requireReload("Save could not be confirmed. Reload saved setup before editing again.");
        return;
      }
      setView({kind:"ready",saved:updated,chosen:updated.completed,notice:"Setup checklist saved."});
    }catch(error){
      if(active.current!==controller||document.visibilityState!=="visible")return;
      if(error instanceof ApiFailure&&error.status===401)onExpired(sessionRef);
      requireReload(error instanceof ApiFailure&&error.status===409
        ?"Saved setup changed. Reload before editing again."
        :"Save could not be confirmed. Reload saved setup before editing again.");
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  }

  const editable=view.kind==="ready"&&view.saved.revision<Number.MAX_SAFE_INTEGER;
  const nextSavedStep=view.kind==="ready"?steps.find(step=>!view.saved.completed.includes(step)):undefined;
  return <div className={styles.preparation}>
    <button ref={toggle} type="button" className="sq-outline" aria-expanded={view.kind!=="closed"} aria-controls={panelId}
      onClick={open}>{view.kind==="closed"?"View saved setup":"Close saved setup"}</button>
    <div id={panelId} hidden={view.kind==="closed"}>
      {view.kind==="loading"&&<p role="status">Checking saved setup…</p>}
      {view.kind==="unavailable"&&<p role="status">Saved setup is unavailable. No changes were made.</p>}
      {(view.kind==="unavailable"||view.kind==="loading"&&view.retry)&&
        <button ref={retryButton} type="button" className="sq-outline" aria-disabled={view.kind==="loading"}
          onClick={()=>{if(view.kind==="unavailable")void load(true);}}>Check saved setup again</button>}
      {view.kind==="reload"&&<>
        <p role="alert">{view.notice}</p>
        <button ref={reloadButton} type="button" className="sq-outline" onClick={()=>{
          if(document.activeElement===reloadButton.current)toggle.current?.focus();
          void load();
        }}>Reload saved setup</button>
      </>}
      {(view.kind==="ready"||view.kind==="saving")&&<>
        <p role="status">{view.kind==="saving"?"Saving setup checklist…":`${view.notice?view.notice+" ":""}Saved setup (test only). ${view.saved.completed.length} of ${steps.length} steps ready.`}</p>
        {nextSavedStep&&editable&&<div className="sq-form">
          <p id={panelId+"-next"}>Next step in your saved setup: {labels[nextSavedStep]}.</p>
          <button type="button" className="sq-outline" aria-describedby={panelId+"-next"}
            onClick={()=>stepInputs.current[nextSavedStep]?.focus()}>Continue checklist</button>
        </div>}
        {view.kind==="ready"&&!nextSavedStep&&<p>All preparation steps are marked ready. Your application status is unchanged.</p>}
        <form onSubmit={event=>void save(event)}>
          <fieldset disabled={!editable}>
            <legend>Setup checklist (test only)</legend>
            {steps.map(step=><label key={step}>
              <input ref={input=>{if(input)stepInputs.current[step]=input;else delete stepInputs.current[step];}} type="checkbox" checked={view.chosen.includes(step)} onChange={event=>{
                const checked=event.currentTarget.checked;
                setView(previous=>previous.kind==="ready"?{...previous,notice:"",chosen:steps.filter(candidate=>
                  candidate===step?checked:previous.chosen.includes(candidate))}:previous);
              }}/><span>{labels[step]}</span>
            </label>)}
          </fieldset>
          <button ref={saveButton} type="submit" className="sq-outline" aria-disabled={!editable||view.kind!=="ready"||matches(view.saved.completed,view.chosen)}>
            Save setup checklist
          </button>
        </form>
        <p>This test checklist does not affect verification, payment, or access.</p>
      </>}
    </div>
  </div>;
}
