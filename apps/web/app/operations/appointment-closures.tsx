"use client";
import {useEffect,useEffectEvent,useRef,useState} from "react";
import {apiBase,ApiFailure,localDate,request} from "../../lib/schedule-api";
import type {Session} from "../../lib/schedule-api";

type ClosureList={days:string[];timezone:string};
const endpoint="/schedule/appointment-closures";

export function AppointmentClosures({tenant,session,onChanged,onExpired}:{
  tenant:string;session:Session;onChanged:()=>void;onExpired:()=>void;
}){
  const [open,setOpen]=useState(false);
  const [reload,setReload]=useState(0);
  const [settledReload,setSettledReload]=useState(0);
  const [snapshot,setSnapshot]=useState<ClosureList|null>(null);
  const [today,setToday]=useState("");
  const [day,setDay]=useState("");
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const write=useRef<AbortController|null>(null);
  const sessionRef=session.session_id;
  const refreshing=reload!==settledReload;
  const loading=!snapshot&&!error;
  const expireRead=useEffectEvent(()=>onExpired());
  useEffect(()=>()=>write.current?.abort(),[]);
  useEffect(()=>{
    if(!open||working)return;
    const ctrl=new AbortController();
    void request<ClosureList>(apiBase,endpoint,{tenant,sessionRef,signal:ctrl.signal}).then(data=>{
      if(ctrl.signal.aborted)return;
      setSettledReload(reload);setSnapshot(data);setToday(localDate(new Date().toISOString(),data.timezone));setError("");
    }).catch(e=>{
      if(ctrl.signal.aborted)return;
      setSettledReload(reload);setSnapshot(null);
      if(e instanceof ApiFailure&&e.status===401){expireRead();return;}
      setError(e instanceof Error?e.message:"Could not load appointment closures.");
    });
    return()=>ctrl.abort();
  },[open,reload,sessionRef,tenant,working]);
  async function change(target:string,closed:boolean){
    if(!snapshot||refreshing||write.current||!target)return;
    const ctrl=new AbortController();
    write.current=ctrl;setWorking(true);setNotice("");setError("");
    try{
      const result=await request<{day:string;closed:boolean}>(apiBase,closed?endpoint:endpoint+"/"+encodeURIComponent(target),{
        method:closed?"PUT":"DELETE",tenant,sessionRef,signal:ctrl.signal,...(closed?{body:{day:target}}:{}),
      });
      if(ctrl.signal.aborted)return;
      setSnapshot(old=>old?{...old,days:[...old.days.filter(d=>d!==result.day),...(result.closed?[result.day]:[])].sort()}:null);
      if(result.closed)setDay("");
      setNotice(result.closed?"Date closed for new appointments.":"Date reopened for new appointments.");
      onChanged();
    }catch(e){
      if(ctrl.signal.aborted)return;
      if(e instanceof ApiFailure&&e.status===401){onExpired();return;}
      setError(e instanceof Error?e.message:"Could not save appointment closures.");
    }finally{
      if(write.current===ctrl)write.current=null;
      if(!ctrl.signal.aborted)setWorking(false);
    }
  }

  return <details className="sq-panel wf-config-card" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Appointment closures</summary>
    <p>Block new appointments on a holiday or closure day. Existing appointments stay booked. Walk-ins are not affected.</p>
    <button type="button" className="sq-outline" aria-disabled={loading||working||refreshing}
      onClick={()=>{if(!loading&&!working&&!refreshing)setReload(n=>n+1);}}>Refresh appointment closures</button>
    {refreshing?<p role="status">Refreshing appointment closures.</p>:loading&&<p role="status">Loading appointment closures.</p>}
    {snapshot&&<>
      <form className="sq-form" onSubmit={e=>{e.preventDefault();void change(day,true);}}>
        <label>Close appointment date ({snapshot.timezone})<input type="date" required min={today||undefined} value={day} onChange={e=>setDay(e.target.value)} disabled={working||refreshing}/></label>
        <button className="sq-primary" disabled={!day||working||refreshing}>Close date for new appointments</button>
      </form>
      {snapshot.days.length===0?<p>No upcoming appointment closures.</p>:<ul>
        {snapshot.days.map(closed=><li key={closed}><time dateTime={closed}>{closed}</time>{" "}<button type="button" className="sq-outline" disabled={working||refreshing} aria-label={"Reopen "+closed} onClick={()=>void change(closed,false)}>Reopen</button></li>)}
      </ul>}
    </>}
    {error&&!refreshing&&<p role="alert" className="sq-error">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
