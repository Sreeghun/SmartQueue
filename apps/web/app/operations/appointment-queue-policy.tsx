"use client";
import {useEffect,useEffectEvent,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";

type Props={tenant:string;sessionRef:string;onExpired:()=>void};
type Policy={arrival_grace_minutes:number;business_recovery_grace_minutes:number;version:number};
const endpoint="/schedule/appointment-queue-policy";

export function AppointmentQueuePolicy(props:Props){
  return <PolicyForm key={props.tenant+":"+props.sessionRef} {...props}/>;
}

function PolicyForm({tenant,sessionRef,onExpired}:Props){
  const [open,setOpen]=useState(false);
  const [reload,setReload]=useState(0);
  const [policy,setPolicy]=useState<Policy|null>(null);
  const [arrival,setArrival]=useState("");
  const [business,setBusiness]=useState("");
  const [pending,setPending]=useState(false);
  const [stale,setStale]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const write=useRef<AbortController|null>(null);
  function loadForm(data:Policy){
    setPolicy(data);setArrival(String(data.arrival_grace_minutes));setBusiness(String(data.business_recovery_grace_minutes));
    setStale(false);setError("");
  }
  const readResult=useEffectEvent(loadForm);
  const expireRead=useEffectEvent(onExpired);
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const ctrl=new AbortController();
    void request<Policy>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(data=>{
      if(!ctrl.signal.aborted)readResult(data);
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){expireRead();return;}
      setPolicy(null);setError(e instanceof Error?e.message:"Could not load appointment grace settings.");
    });
    return()=>ctrl.abort();
  },[open,reload,sessionRef,tenant]);

  async function save(){
    const a=Number(arrival), b=Number(business);
    if(!policy||stale||write.current||!Number.isInteger(a)||a<5||a>120||!Number.isInteger(b)||b<10||b>120)return;
    if(a===policy.arrival_grace_minutes&&b===policy.business_recovery_grace_minutes)return;
    const ctrl=new AbortController();
    write.current=ctrl;setPending(true);setNotice("");setError("");
    try{
      const data=await request<Policy>(apiBase,endpoint,{method:"PUT",tenant,sessionRef,signal:ctrl.signal,body:{
        arrival_grace_minutes:a,business_recovery_grace_minutes:b,expected_version:policy.version,
      }});
      if(!ctrl.signal.aborted){loadForm(data);setNotice("Appointment grace settings saved.");}
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      if(e instanceof ApiFailure&&e.status===409){
        setStale(true);setError("Someone changed these settings. Load the current settings before saving again.");return;
      }
      setStale(true);setError("Save could not be confirmed. Load the current settings before trying again.");
    }finally{
      if(write.current===ctrl)write.current=null;
      if(!ctrl.signal.aborted)setPending(false);
    }
  }
  const unchanged=!!policy&&arrival===String(policy.arrival_grace_minutes)&&business===String(policy.business_recovery_grace_minutes);
  function refresh(){
    setPolicy(null);setError("");setNotice("");setReload(n=>n+1);
  }
  return <details className="sq-panel wf-config-card" onToggle={e=>{
    if(e.currentTarget.open)setOpen(true);else setNotice("");
  }}>
    <summary>Appointment no-show grace</summary>
    <p>Give customers time to arrive and additional time after earlier service runs late. Staff still mark no-shows manually. Walk-ins and existing booking statuses are not changed.</p>
    {!policy&&!error&&<p role="status">Loading appointment grace settings.</p>}
    {policy&&<form className="sq-form" onSubmit={e=>{e.preventDefault();void save();}}>
      <label>Arrival grace (minutes)
        <input type="number" min={5} max={120} step={1} required value={arrival} disabled={pending||stale}
          onChange={e=>{setArrival(e.target.value);setNotice("");}}/>
        <small>From the scheduled start. 5–120 minutes.</small>
      </label>
      <label>Business recovery grace (minutes)
        <input type="number" min={10} max={120} step={1} required value={business} disabled={pending||stale}
          onChange={e=>{setBusiness(e.target.value);setNotice("");}}/>
        <small>From the latest finish of earlier service. 10–120 minutes. Unfinished earlier service always blocks a no-show.</small>
      </label>
      <button className="sq-primary" disabled={unchanged||pending||stale}>{pending?"Saving…":"Save grace settings"}</button>
    </form>}
    {error&&<p role="alert" className="sq-error">{error}</p>}
    {error&&(!policy||stale)&&<button type="button" className="sq-outline" onClick={refresh}>Load current settings</button>}
    {notice&&<p role="status" className="sq-positive">{notice}</p>}
  </details>;
}
