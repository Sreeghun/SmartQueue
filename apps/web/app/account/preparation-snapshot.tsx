import {useEffect,useId,useRef,useState} from "react";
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
type View={kind:"closed"|"loading"|"unavailable"}|{kind:"ready";completed:Step[]};

function validate(value:unknown,id:string):Step[]|null{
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
  return checked;
}

export function PreparationSnapshot({id,sessionRef,onExpired}:{id:string;sessionRef:string;onExpired:(ref:string)=>void}){
  const panelId=useId();
  const [view,setView]=useState<View>({kind:"closed"});
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    const hide=()=>{
      active.current?.abort();
      active.current=null;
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
  async function open(){
    if(view.kind!=="closed"){
      active.current?.abort();
      active.current=null;
      setView({kind:"closed"});
      return;
    }
    if(active.current||document.visibilityState!=="visible")return;
    const controller=new AbortController();
    active.current=controller;
    setView({kind:"loading"});
    const timer=window.setTimeout(()=>controller.abort(),12000);
    try{
      const reply=await request<unknown>(apiBase,`/business-applications/${encodeURIComponent(id)}/preparation-draft`,{sessionRef,signal:controller.signal});
      if(active.current!==controller||document.visibilityState!=="visible")return;
      const completed=validate(reply,id);
      setView(completed?{kind:"ready",completed}:{kind:"unavailable"});
    }catch(error){
      if(active.current!==controller)return;
      if(error instanceof ApiFailure&&error.status===401)onExpired(sessionRef);
      setView({kind:"unavailable"});
    }finally{
      window.clearTimeout(timer);
      if(active.current===controller)active.current=null;
    }
  }
  return <div className={styles.preparation}>
    <button type="button" className="sq-outline" aria-expanded={view.kind!=="closed"} aria-controls={panelId}
      onClick={()=>void open()}>{view.kind==="closed"?"View saved setup":"Close saved setup"}</button>
    <div id={panelId} hidden={view.kind==="closed"}>
      {view.kind==="loading"&&<p role="status">Checking saved setup…</p>}
      {view.kind==="unavailable"&&<p role="status">Saved setup is unavailable. No changes were made.</p>}
      {view.kind==="ready"&&<>
        <p role="status">Saved setup preview (test only). {view.completed.length} of {steps.length} steps ready.</p>
        <ul>{steps.map(step=><li key={step}><strong>{labels[step]}</strong><span>{view.completed.includes(step)?"Ready":"Not saved"}</span></li>)}</ul>
        <p>This read-only checklist does not affect verification, payment, or access.</p>
      </>}
    </div>
  </div>;
}
