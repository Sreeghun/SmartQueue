import {localDate} from "../../../packages/schedule-client/index.ts";
import type {Slot} from "../../../packages/schedule-client/index.ts";
import {isVisitDay} from "../../../packages/schedule-client/visit-day-filter.ts";

export const professionalSummaryTtl=30_000;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const instant=/^([0-9]{4}-[0-9]{2}-[0-9]{2})T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])$/;
const label=(value:unknown,max=120):value is string=>typeof value==="string"&&value.trim()===value&&
  value.length>0&&value.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(value);

export type ProfessionalSummary={
  id:string; name:string; specialty:string; services:string[]; locations:string[];
  next:{startsAt:string; label:string};
};

export function publicProfessionalSummaries(rows:readonly Slot[],tenant:string,day:string,timezone:string,
  receivedAt:number,now:number):ProfessionalSummary[]{
  if(!isVisitDay(day)||!Number.isFinite(receivedAt)||receivedAt<=0||!Number.isFinite(now)||receivedAt>now||
    now-receivedAt>=professionalSummaryTtl||!Array.isArray(rows)||rows.length>100)return [];
  let dateFormat:Intl.DateTimeFormat;
  try{
    dateFormat=new Intl.DateTimeFormat("en-IN",{timeZone:timezone,hour:"numeric",minute:"2-digit",timeZoneName:"shortOffset"});
  }catch{return [];}
  const result=new Map<string,ProfessionalSummary>();
  const blocked=new Set<string>();
  for(const row of rows){
    if(!row||row.tenant_id!==tenant||row.timezone!==timezone||row.allocation!=="appointment"||
      row.published!==true||row.available!==true||typeof row.professional_id!=="string"||
      !uuid.test(row.professional_id)||!label(row.professional)||!label(row.specialty)||!label(row.service)||
      (row.branch_name!=null&&!label(row.branch_name))||typeof row.starts_at!=="string")continue;
    const date=instant.exec(row.starts_at)?.[1];
    const start=Date.parse(row.starts_at);
    if(!date||!isVisitDay(date)||!(start>now)||localDate(row.starts_at,timezone)!==day)continue;
    const id=row.professional_id;
    if(blocked.has(id))continue;
    const previous=result.get(id);
    if(previous&&(previous.name!==row.professional||previous.specialty!==row.specialty)){
      blocked.add(id);
      result.delete(id);
      continue;
    }
    const earliest=!previous||start<Date.parse(previous.next.startsAt);
    result.set(id,{
      id,name:row.professional,specialty:row.specialty,
      services:[...new Set([...(previous?.services??[]),row.service])].sort(),
      locations:[...new Set([...(previous?.locations??[]),...(row.branch_name?[row.branch_name]:[])])].sort(),
      next:earliest?{startsAt:row.starts_at,label:dateFormat.format(start)}:previous.next,
    });
  }
  return [...result.values()].sort((a,b)=>Date.parse(a.next.startsAt)-Date.parse(b.next.startsAt)||a.name.localeCompare(b.name));
}
