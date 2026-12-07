"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { SlotAssignmentFields, slotAssignment } from "./slot-assignment";
import { apiBase, formatTime, localDate, request } from "../../lib/schedule-api";
import type { Professional, RecurringRule, Service, Session, Tenant } from "../../lib/schedule-api";

export function RecurringStudio({session,tenant,services,professionals,onChanged}:{session:Session;tenant:Tenant;services:Service[];professionals:Professional[];onChanged:()=>void}) {
  const [rules,setRules]=useState<RecurringRule[]>([]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [first,setFirst]=useState("");
  const [editing,setEditing]=useState<RecurringRule|null>(null);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    try {
      const data=await request<RecurringRule[]>(apiBase,"/schedule/recurring",{sessionRef:session.session_id,tenant:tenant.id,signal});
      if(signal?.aborted)return;
      setRules(data);setLoaded(true);setError("");
    } catch(e) { if(!signal?.aborted){setRules([]);setLoaded(false);setError(e instanceof Error?e.message:"Rules unavailable.");} }
  },[session.session_id,tenant.id]);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{setFirst(localDate(new Date().toISOString(),tenant.timezone));void refresh(controller.signal);},0);
    const periodic=setInterval(()=>void refresh(controller.signal),30000);
    return()=>{clearTimeout(timer);clearInterval(periodic);controller.abort();};
  },[refresh,tenant.timezone]);
  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy||!loaded)return;
    const data=new FormData(e.currentTarget);
    const closed=String(data.get("closed")??"").split(/[\s,]+/).filter(Boolean);
    if(closed.some(d=>!/^\d{4}-\d{2}-\d{2}$/.test(d))){setError("Enter closure dates as YYYY-MM-DD, separated by commas.");return;}
    setBusy(true);setError("");setNotice("");
    try {
      const rule=await request<RecurringRule>(apiBase,editing?`/schedule/recurring/${editing.id}`:"/schedule/recurring",{method:editing?"PATCH":"POST",sessionRef:session.session_id,tenant:tenant.id,body:{...slotAssignment(data),...(editing?{}:{professional_id:data.get("professional"),service_id:data.get("service")}),first_date:first,opens:data.get("opens"),closes:data.get("closes"),weekdays:data.getAll("weekday").map(Number),break_start:data.get("break_start")||null,break_end:data.get("break_end")||null,buffer_min:Number(data.get("buffer")),walk_in_every:Number(data.get("reserve")),horizon_days:Number(data.get("horizon")),closed_dates:closed}});
      setEditing(null);setFirst(localDate(new Date().toISOString(),tenant.timezone));await refresh();onChanged();setNotice(`Rule saved · ${rule.created} intervals added · ${rule.conflicts} conflicts preserved.`);
    }catch(e){setError(e instanceof Error?e.message:"Unable to save rule.");}finally{setBusy(false);}
  }
  async function resume(rule:RecurringRule){
    if(busy||!loaded||!window.confirm("Resume generation with the saved policy?"))return;
    setBusy(true);setError("");setNotice("");
    try{await request(apiBase,`/schedule/recurring/${rule.id}/resume`,{method:"POST",sessionRef:session.session_id,tenant:tenant.id});await refresh();onChanged();setNotice("Automatic generation resumed.");}catch(e){setError(e instanceof Error?e.message:"Unable to resume rule.");}finally{setBusy(false);}
  }
  async function stop(rule:RecurringRule){
    if(busy||!loaded||!window.confirm("Stop future automatic generation? Existing published slots and bookings will remain."))return;
    setBusy(true);setError("");setNotice("");
    try{await request(apiBase,`/schedule/recurring/${encodeURIComponent(rule.id)}/stop`,{method:"POST",sessionRef:session.session_id,tenant:tenant.id});await refresh();onChanged();setNotice("Automatic generation stopped. Existing intervals remain.");}catch(e){setError(e instanceof Error?e.message:"Unable to stop rule.");}finally{setBusy(false);}
  }
  const candidates=professionals.filter(p=>!rules.some(r=>r.professional_id===p.id));
  return <section className="sq-section" id="recurring-schedule"><div className="sq-section-head"><div><p className="sq-kicker">Availability / automation</p><h2>Rolling schedule</h2></div><button type="button" className="sq-outline" disabled={busy} onClick={()=>void refresh()}>Refresh rules</button></div>
    <div className="sq-panel"><p>Set one recurring service schedule per professional. WINTERFELL replenishes the rolling window while the backend is running. Existing slots and bookings are never changed; overlapping intervals are skipped.</p>
      {error&&<p role="alert" className="sq-error">{error}</p>}{notice&&<p role="status" className="sq-positive">{notice}</p>}
      {!loaded?<p role="status">Loading authorized rules…</p>:<><div className="wf-rule-list">{rules.map(r=><article className="wf-rule-row" key={r.id}><div><strong>{professionals.find(p=>p.id===r.professional_id)?.name??"Professional"} · {services.find(s=>s.id===r.service_id)?.name??"Service"}</strong><p>{r.active?"Rolling availability active":"Stopped · existing intervals remain"} · {r.horizon_days}-day window · {r.opens.slice(0,5)}–{r.closes.slice(0,5)}</p><div className="wf-rule-metrics"><span>{r.created} created</span><span>{r.existing} reused</span><span>{r.conflicts} conflicts</span><span>{r.skipped_days} DST days skipped</span></div>{r.active&&<small>Next refresh due {formatTime(r.next_refresh_at,tenant.timezone)}</small>}</div><div className="sq-actions"><button type="button" className="sq-outline" disabled={busy} onClick={()=>{setEditing(r);setFirst(r.first_date);}}>Edit rule</button>{r.active?<button type="button" className="sq-outline" disabled={busy} onClick={()=>void stop(r)}>Stop generation</button>:<button type="button" className="sq-outline" disabled={busy} onClick={()=>void resume(r)}>Resume generation</button>}</div></article>)}</div>
      <form key={editing?.id??"new"} className="sq-form" onSubmit={create}><h3>{editing?"Revise future generation":"New recurring rule"}</h3><p>Revisions affect newly generated capacity only. Existing published slots and bookings remain unchanged. A stopped rule stays stopped until resumed.</p>{editing&&<button type="button" className="sq-outline" onClick={()=>{setEditing(null);setFirst(localDate(new Date().toISOString(),tenant.timezone));}}>Cancel edit</button>}<div className="wf-form-grid">{!editing&&<><label>Professional<select name="professional" required><option value="">Choose</option>{candidates.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Service<select name="service" required><option value="">Choose</option>{services.filter(s=>s.active&&s.duration_min>=15).map(s=><option key={s.id} value={s.id}>{s.name} · {s.duration_min} min</option>)}</select></label></>}<SlotAssignmentFields sessionRef={session.session_id} tenant={tenant.id} initialBranch={editing?.branch_id??""} initialResource={editing?.resource_id??""}/><label>First date<input type="date" value={first} onChange={e=>setFirst(e.target.value)} required/></label><label>Rolling window (days)<input name="horizon" type="number" min={7} max={60} defaultValue={editing?.horizon_days??31} required/></label><label>Opens<input name="opens" type="time" defaultValue={editing?.opens.slice(0,5)??"09:00"} required/></label><label>Closes<input name="closes" type="time" defaultValue={editing?.closes.slice(0,5)??"17:00"} required/></label><label>Break begins<input name="break_start" type="time" defaultValue={editing?(editing.break_start?.slice(0,5)??""):"13:00"}/></label><label>Break ends<input name="break_end" type="time" defaultValue={editing?(editing.break_end?.slice(0,5)??""):"14:00"}/></label><label>Buffer (minutes)<input name="buffer" type="number" min={0} max={120} defaultValue={editing?.buffer_min??10} required/></label><label>Every Nth interval for walk-ins<input name="reserve" type="number" min={0} max={30} defaultValue={editing?.walk_in_every??4} required/></label></div><fieldset><legend>Working weekdays</legend><div className="wf-weekdays">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d,i)=><label key={d} className="sq-check"><input name="weekday" type="checkbox" value={i} defaultChecked={editing?editing.weekdays.includes(i):i<5}/>{d}</label>)}</div></fieldset><label>Closure dates (optional, YYYY-MM-DD, comma-separated)<textarea name="closed" defaultValue={editing?.closed_dates.join(", ")??""} rows={2} maxLength={800} placeholder="2027-01-01, 2027-01-14"/></label><button className="sq-primary" disabled={busy||!first||(!editing&&(!candidates.length||!services.some(s=>s.active&&s.duration_min>=15)))}>{busy?"Saving…":editing?"Save future policy":"Save and publish rolling availability"}</button></form></>}
    </div></section>;
}
