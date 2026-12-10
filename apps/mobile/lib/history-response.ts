import type { Booking } from "../../../packages/schedule-client/index";

const statuses=new Set(["confirmed","checked_in","serving","completed","cancelled","no_show","skipped"]);
const reference=(value:unknown)=>typeof value==="string"&&/^[a-z0-9_-]{1,80}$/i.test(value);
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const label=(value:unknown,max:number)=>typeof value==="string"&&value.length<=2*max&&value.trim().length>0&&[...value].length<=max;
const date=(value:unknown)=>typeof value==="string"&&value.length<=40&&Number.isFinite(Date.parse(value));
const positive=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>0;

export function readBookingHistory(payload:unknown):Booking[]|null {
  if(!Array.isArray(payload))return null;
  const seen=new Set<string>(),zones=new Set<string>();
  for(const row of payload as unknown[]){
    if(!object(row)||typeof row.id!=="string"||!reference(row.id)||seen.has(row.id)||
      typeof row.status!=="string"||!statuses.has(row.status)||!positive(row.version)||!positive(row.token_number)||
      (row.source!==undefined&&!label(row.source,40))||(row.risk!==undefined&&!label(row.risk,40))||
      (row.ahead!=null&&(typeof row.ahead!=="number"||!Number.isSafeInteger(row.ahead)||row.ahead<0))||
      (row.deadline!=null&&!date(row.deadline))||(row.actual_finish!=null&&!date(row.actual_finish))||
      (row.dependent!=null&&(!object(row.dependent)||!label(row.dependent.name,160))))return null;
    const slot=row.slot;
    if(!object(slot)||!reference(slot.id)||!reference(slot.tenant_id)||(slot.service_id!=null&&!reference(slot.service_id))||
      !label(slot.business,160)||!label(slot.professional,160)||!label(slot.service,160)||
      (slot.branch_name!=null&&!label(slot.branch_name,120))||!date(slot.starts_at)||
      (slot.estimated_finish!=null&&!date(slot.estimated_finish))||(slot.upper_finish!=null&&!date(slot.upper_finish))||
      typeof slot.timezone!=="string"||!label(slot.timezone,128))return null;
    if(!zones.has(slot.timezone)){
      try{new Intl.DateTimeFormat("en-IN",{timeZone:slot.timezone});}
      catch{return null;}
      zones.add(slot.timezone);
    }
    seen.add(row.id);
  }
  return payload as Booking[];
}
