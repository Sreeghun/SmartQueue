import {useId} from "react";

export type OpeningInterval={weekday:number;opens_at:string;closes_at:string};
export const weekdays=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
export function OpeningHours({hours,timezone,branch=false}:{hours:OpeningInterval[]|undefined;timezone:string;branch?:boolean}){
  const id=useId();
  return <section className="sq-panel" aria-labelledby={id}>
    <h2 id={id}>{branch?"Branch opening hours":"Opening hours"}</h2>
    {hours?.length?<><p>Business-provided hours ({timezone}). Check availability for appointment times and holiday changes.</p>
      <dl className="sq-list">{hours.map(({weekday,opens_at,closes_at})=><div key={weekday}>
        <dt><strong>{weekdays[weekday]}</strong></dt><dd>{opens_at}–{closes_at}</dd>
      </div>)}</dl>
    </>:<p>This {branch?"branch":"business"} hasn’t published opening hours. You can still check appointment availability.</p>}
  </section>;
}


export function OpeningHoursFields({hours,onChange}:{hours:OpeningInterval[];onChange:(day:number,row:OpeningInterval|null)=>void}){
  return weekdays.map((name,weekday)=>{
    const row=hours.find(entry=>entry.weekday===weekday);
    return <fieldset key={name} className="sq-form">
      <legend>{name}</legend>
      <label><input type="checkbox" aria-label={`List ${name} hours`} checked={!!row}
        onChange={e=>onChange(weekday,e.target.checked?{weekday,opens_at:"",closes_at:""}:null)}/> List hours</label>
      {row&&<>
        <label>Opens<input type="time" aria-label={`${name} opens`} required value={row.opens_at} onChange={e=>onChange(weekday,{...row,opens_at:e.target.value})}/></label>
        <label>Closes<input type="time" aria-label={`${name} closes`} required value={row.closes_at} onChange={e=>onChange(weekday,{...row,closes_at:e.target.value})}/></label>
      </>}
    </fieldset>;
  });
}

export function listedHoursValid(hours:OpeningInterval[]){
  return hours.every(row=>row.opens_at&&row.closes_at&&row.opens_at<row.closes_at);
}
