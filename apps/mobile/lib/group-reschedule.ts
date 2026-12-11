import {bookingGroupsPath,catalogDayPath,localDate} from "../../../packages/schedule-client/index.ts";
import type {Booking,GroupBookingPreview,GroupBookingReceipt,Slot} from "../../../packages/schedule-client/index.ts";
import {readMobileCatalog} from "./availability-response.ts";

export type GroupMove = {
  items: {booking_id:string;expected_version:number;slot_id:string}[];
  accept_risk:boolean;
  deadline?:string|null;
};
export type GroupMovePreview = GroupBookingPreview & {
  requires_risk_acceptance:boolean;
  members:{booking_id:string;slot_id:string;deadline:string|null;risk:string}[];
};
export type GroupMoveAttempt = {body:GroupMove;fingerprint:string;key:string};
export type PickedSlots = Readonly<Partial<Record<string,Slot>>>;

export const groupMovePath=(id:string,preview=false)=>
  `${bookingGroupsPath}/${encodeURIComponent(id)}/reschedule${preview?"/preview":""}`;

export function groupCanMove(group:GroupBookingReceipt,now=Date.now()):boolean{
  return group.items.length>=2&&group.items.length<=5&&group.items.every(item=>
    item.status==="confirmed"&&item.source==="self"&&item.slot.allocation==="appointment"&&
    !item.counter_id&&!!item.slot.service_id&&Date.parse(item.slot.starts_at)>now);
}

export function groupReplacementPath(original:Slot,day:string):string{
  // The server search narrows the page; the exact service ID is still checked
  // independently because different service names may share a search match.
  const search=original.service.trim();
  return catalogDayPath(original.tenant_id,day)+(search.length>0&&search.length<=80
    ? "&service="+encodeURIComponent(search) : "");
}

export function replacementSlots(rows:readonly Slot[],original:Slot,day:string,now=Date.now()):Slot[]{
  if(!original.service_id)return [];
  return rows.filter(slot=>slot.id!==original.id&&slot.service_id===original.service_id
    &&slot.tenant_id===original.tenant_id&&slot.available&&slot.published
    &&slot.allocation==="appointment"&&Date.parse(slot.starts_at)>now
    &&localDate(slot.starts_at,original.timezone)===day);
}

export function lookupInitialDay(booking:Booking,now=Date.now()):string{
  const day=localDate(booking.slot.starts_at,booking.slot.timezone);
  const today=localDate(new Date(now).toISOString(),booking.slot.timezone);
  return day>=today?day:today;
}

export function groupMoveInput(group:GroupBookingReceipt,selected:PickedSlots,acceptRisk:boolean,now=Date.now(),deadline?:string|null):GroupMove|null{
  if(!groupCanMove(group,now))return null;
  const items:GroupMove["items"]=[];
  const seen=new Set<string>();
  for(const member of group.items){
    const chosen=selected[member.id];
    if(!chosen||seen.has(chosen.id))return null;
    const day=localDate(chosen.starts_at,member.slot.timezone);
    if(!replacementSlots([chosen],member.slot,day,now).length)return null;
    items.push({booking_id:member.id,expected_version:member.version,slot_id:chosen.id});
    seen.add(chosen.id);
  }
  return {items,accept_risk:acceptRisk,...(deadline!==undefined?{deadline}:{})};
}

export function matchesGroupPreview(result:GroupMovePreview,body:GroupMove):boolean{
  return !!result&&typeof result.requires_risk_acceptance==="boolean"&&Array.isArray(result.members)&&Array.isArray(result.slots)&&
    (body.deadline===undefined||(body.deadline===null?result.deadline===null:
      typeof result.deadline==="string"&&Date.parse(result.deadline)===Date.parse(body.deadline)))&&
    result.members.length===body.items.length&&result.slots.length===body.items.length&&
    body.items.every(item=>result.members.some(member=>member.booking_id===item.booking_id&&member.slot_id===item.slot_id)
      &&result.slots.some(slot=>slot.id===item.slot_id));
}

const riskValues=new Set(["none","on_track","tight","at_risk"]);
const verifiedTime=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
const validRisk=(value:unknown)=>typeof value==="string"&&riskValues.has(value);
const risky=(value:string)=>value==="tight"||value==="at_risk";

export function readGroupMovePreview(payload:unknown,body:GroupMove,expected:PickedSlots):GroupMovePreview|null{
  if(!payload||typeof payload!=="object")return null;
  const quote=payload as GroupMovePreview;
  const first=expected[body.items[0]?.booking_id];
  if(!first||!verifiedTime(quote.estimated_finish)||!verifiedTime(quote.upper_finish)||
    Date.parse(quote.estimated_finish)>Date.parse(quote.upper_finish)||
    (quote.deadline!==null&&!verifiedTime(quote.deadline))||!validRisk(quote.risk)||
    !Array.isArray(quote.members)||quote.members.length!==body.items.length||quote.members.some(member=>
      !member||typeof member!=="object"||(member.deadline!==null&&!verifiedTime(member.deadline))||!validRisk(member.risk)))return null;
  try{
    const slots=readMobileCatalog(quote.slots,{business:first.tenant_id,limit:5});
    if(!matchesGroupPreview(quote,body)||((risky(quote.risk)||quote.members.some(member=>risky(member.risk)))&&
      !quote.requires_risk_acceptance))return null;
    return body.items.every(item=>{
      const picked=expected[item.booking_id];
      const slot=slots.find(row=>row.id===item.slot_id);
      return picked&&slot&&slot.available&&slot.service_id===picked.service_id&&slot.professional_id===picked.professional_id&&
        (slot.branch_name??null)===(picked.branch_name??null)&&slot.timezone===picked.timezone&&
        Date.parse(slot.starts_at)===Date.parse(picked.starts_at);
    })?quote:null;
  }catch{return null;}
}

export function groupMoveAttempt(previous:GroupMoveAttempt|null,body:GroupMove,key:()=>string):GroupMoveAttempt{
  const fingerprint=JSON.stringify(body);
  return previous?.fingerprint===fingerprint?previous:{body,fingerprint,key:key()};
}
