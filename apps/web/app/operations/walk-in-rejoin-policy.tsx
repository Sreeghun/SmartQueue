"use client";

import {useEffect,useEffectEvent,useRef,useState} from "react";
import {apiBase,ApiFailure,request} from "../../lib/schedule-api";

type Policy={window_minutes:number|null;version:number};
type Props={tenant:string;sessionRef:string;onExpired:()=>void};
const endpoint="/queue/walk-in-rejoin-policy";

export function WalkInRejoinPolicy(props:Props){
  return <PolicyForm key={props.tenant+":"+props.sessionRef} {...props}/>;
}

function PolicyForm({tenant,sessionRef,onExpired}:Props){
  const [open,setOpen]=useState(false);
  const [policy,setPolicy]=useState<Policy|null>(null);
  const [mode,setMode]=useState("same-day");
  const [minutes,setMinutes]=useState("15");
  const [revision,setRevision]=useState(0);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const writer=useRef<AbortController|null>(null);
  const expired=useEffectEvent(onExpired);
  function show(policy:Policy){
    setPolicy(policy);
    setMode(policy.window_minutes===null?"same-day":policy.window_minutes===0?"disabled":"window");
    if(policy.window_minutes)setMinutes(String(policy.window_minutes));
  }
  const display=useEffectEvent(show);
  useEffect(()=>()=>writer.current?.abort(),[]);
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    void request<Policy>(apiBase,endpoint,{tenant,sessionRef,signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)display(data);
    }).catch(failure=>{
      if(controller.signal.aborted)return;
      if(failure instanceof ApiFailure&&failure.status===401)expired();
      else setError("Could not load the current walk-in rejoin policy.");
    });
    return()=>controller.abort();
  },[open,revision,tenant,sessionRef]);

  const value=mode==="same-day"?null:mode==="disabled"?0:Number(minutes);
  const valid=mode!=="window"||Number.isInteger(value)&&Number(value)>=5&&Number(value)<=120;
  async function save(){
    if(!policy||!valid||value===policy.window_minutes||writer.current)return;
    const ctrl=new AbortController();writer.current=ctrl;
    setPending(true);setError("");setNotice("");
    try{
      const result=await request<Policy>(apiBase,endpoint,{tenant,sessionRef,method:"PUT",signal:ctrl.signal,
        body:{window_minutes:value,expected_version:policy.version}});
      if(!ctrl.signal.aborted){show(result);setNotice("Walk-in rejoin policy saved.");}
    }catch(failure){
      if(ctrl.signal.aborted)return;
      if(failure instanceof ApiFailure&&failure.status===401){onExpired();return;}
      setPolicy(null);
      setError("Save could not be confirmed. Reload the current policy before trying again.");
    }finally{
      if(writer.current===ctrl)writer.current=null;
      if(!ctrl.signal.aborted)setPending(false);
    }
  }

  return <details className="sq-panel wf-config-card" onToggle={event=>{if(event.currentTarget.open)setOpen(true);}}>
    <summary>Missed walk-in rejoin</summary>
    <p>A missed ticket can rejoin at most once, at the back of today’s queue. This never changes appointments or tickets already waiting.</p>
    {open&&!policy&&!error&&<p role="status">Loading walk-in rejoin policy.</p>}
    {policy&&<form className="sq-form" onSubmit={event=>{event.preventDefault();void save();}}>
      <label>Allow missed tickets to rejoin
        <select value={mode} disabled={pending} onChange={event=>{setMode(event.target.value);setNotice("");}}>
          <option value="same-day">Any time today</option>
          <option value="window">Only within a set window</option>
          <option value="disabled">Do not allow rejoin</option>
        </select>
      </label>
      {mode==="window"&&<label>Minutes after missed call
        <input type="number" min={5} max={120} step={1} required value={minutes} disabled={pending}
          onChange={event=>{setMinutes(event.target.value);setNotice("");}}/>
      </label>}
      <button type="submit" className="sq-primary" disabled={pending||!valid||value===policy.window_minutes}>
        {pending?"Saving…":"Save rejoin policy"}
      </button>
    </form>}
    {error&&<><p className="sq-error" role="alert">{error}</p><button type="button" className="sq-outline"
      onClick={()=>{setPolicy(null);setError("");setRevision(count=>count+1);}}>Reload rejoin policy</button></>}
    {notice&&<p role="status" className="sq-positive">{notice}</p>}
  </details>;
}
