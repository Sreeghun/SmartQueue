import {useId,useLayoutEffect,useRef,type ReactNode} from "react";

export type OpeningInterval={weekday:number;opens_at:string;closes_at:string};
export const weekdays=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const clock=/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const emptyInterval=(weekday:number):OpeningInterval=>({weekday,opens_at:"",closes_at:""});

export function OpeningHours({hours,timezone,branch=false,nextAction,className=""}:{hours:OpeningInterval[]|undefined;timezone:string;branch?:boolean;nextAction?:ReactNode;className?:string}){
  const id=useId();
  return <section className={"sq-panel "+className} aria-labelledby={id}>
    <h2 id={id}>{branch?"Branch opening hours":"Opening hours"}</h2>
    {hours?.length?<><p>Business-provided hours ({timezone}). {!branch&&"Check availability for appointment times and holiday changes."}</p>
      <dl className="sq-list">{weekdays.map((name,day)=>{
        const ranges=hours.filter(row=>row.weekday===day);
        return ranges.length>0&&<div key={name}>
          <dt><strong>{name}</strong></dt>
          {ranges.map(({opens_at,closes_at})=><dd key={opens_at}>{opens_at}–{closes_at}{closes_at<opens_at?" (next day)":""}</dd>)}
        </div>;
      })}</dl>
    </>:<p>This {branch?"branch":"business"} hasn’t published opening hours. You can still check appointment availability.</p>}
    {nextAction}
  </section>;
}

export function OpeningHoursFields({hours,onChange}:{hours:OpeningInterval[];onChange:(day:number,rows:OpeningInterval[])=>void}){
  const fields=useRef(new Map<string,HTMLElement>());
  const handoff=useRef<string|null>(null);
  useLayoutEffect(()=>{
    if(handoff.current===null)return;
    const destination=fields.current.get(handoff.current);
    handoff.current=null;
    destination?.focus();
  },[hours]);
  function register(key:string,node:HTMLElement|null){
    if(node)fields.current.set(key,node);
    else fields.current.delete(key);
  }
  return weekdays.map((name,weekday)=>{
    const rows=hours.filter(entry=>entry.weekday===weekday);
    function setTime(index:number,key:"opens_at"|"closes_at",value:string){
      onChange(weekday,rows.map((row,i)=>i===index?{...row,[key]:value}:row));
    }
    return <fieldset key={name} className="sq-form">
      <legend>{name}</legend>
      <label><input type="checkbox" aria-label={`List ${name} hours`} checked={rows.length>0}
        onChange={e=>onChange(weekday,e.target.checked?[emptyInterval(weekday)]:[])}/> List hours</label>
      {rows.map((row,index)=><div className="sq-form" key={index}>
        <label>{index===0?"Opens":"Second opening"}<input type="time" aria-label={index===0?`${name} opens`:`${name} second opening`} required
          ref={index===1?node=>register(weekday+":second",node):undefined}
          value={row.opens_at} onChange={e=>setTime(index,"opens_at",e.target.value)}/></label>
        <label>{index===0?"Closes":"Second closing"}<input type="time" aria-label={index===0?`${name} closes`:`${name} second closing`} required
          value={row.closes_at} onChange={e=>setTime(index,"closes_at",e.target.value)}/></label>
        {row.opens_at&&row.closes_at&&row.closes_at<row.opens_at&&<p>Closes the next day at {row.closes_at}.</p>}
      </div>)}
      {rows.length===1&&<button type="button" className="sq-outline" aria-label={`Add a second time range for ${name}`}
        ref={node=>register(weekday+":add",node)}
        onClick={()=>{handoff.current=weekday+":second";onChange(weekday,[...rows,emptyInterval(weekday)]);}}>Add a second time range</button>}
      {rows.length===2&&<button type="button" className="sq-outline" aria-label={`Remove the second time range for ${name}`}
        onClick={()=>{handoff.current=weekday+":add";onChange(weekday,rows.slice(0,1));}}>Remove second time range</button>}
    </fieldset>;
  });
}

export function listedHoursValid(hours:OpeningInterval[]){
  if(hours.some(row=>!Number.isInteger(row.weekday)||row.weekday<0||row.weekday>6||
      row.opens_at.length!==5||row.closes_at.length!==5||!clock.test(row.opens_at)||
      !clock.test(row.closes_at)||row.opens_at===row.closes_at)) return false;
  const minutes=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3));
  if(weekdays.some((_,day)=>hours.filter(row=>row.weekday===day).length>2)) return false;
  const spans=hours.map(row=>{
    const day=row.weekday*1440,start=day+minutes(row.opens_at),end=day+minutes(row.closes_at);
    return {start,end:end>start?end:end+1440};
  }).sort((a,b)=>a.start-b.start);
  return spans.every((span,index)=>span.end<=(spans[index+1]?.start??spans[0].start+7*1440));
}
