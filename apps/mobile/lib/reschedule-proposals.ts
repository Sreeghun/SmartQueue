import {readBookingHistory} from "./history-response.ts";
import type {Booking,Slot} from "../../../packages/schedule-client/index";

export type ProposalSlot=Pick<Slot,"id"|"tenant_id"|"starts_at"|"upper_finish"|"timezone"|"service"|"business"|"professional"|"branch_name">;
export type Proposal={id:string;booking_id:string;current:ProposalSlot;replacement:ProposalSlot;expires_at:string;status:"pending"|"accepted"|"declined"|"expired"|"superseded"};
export const proposalPath="/schedule/reschedule-proposals";

export function formatProposalTime(value:string,timezone:string):string{
  const instant=new Date(value);
  const label=new Intl.DateTimeFormat("en-IN",{
    day:"numeric",month:"short",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:timezone,
    timeZoneName:"shortOffset",
  }).format(instant);
  return `${label} (${timezone})`;
}

export const proposalPending=(proposal:Proposal,now:number)=>proposal.status==="pending"&&Date.parse(proposal.expires_at)>now;
export function deadlineRisk(proposal:Proposal,bookings:Booking[]){
  const deadline=bookings.find(booking=>booking.id===proposal.booking_id)?.deadline;
  return Boolean(deadline&&Date.parse(proposal.replacement.upper_finish)>Date.parse(deadline));
}

export function proposalDecision(id:string,action:"accept"|"decline",acceptRisk=false){
  return {path:proposalPath+"/"+encodeURIComponent(id)+"/"+action,body:action==="accept"?{accept_risk:acceptRisk}:{}};
}

// Updates reads only status and expiry. Undefined is invalid; null is verified empty.
export function readProposalExpiry(value:unknown,now:number):number|null|undefined {
  if(!Array.isArray(value)||value.length>20)return undefined;
  let latest=0;
  const seen=new Set<string>();
  const id=(candidate:unknown):candidate is string=>typeof candidate==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(candidate);
  for(const entry of value as unknown[]){
    if(!entry||typeof entry!=="object")return undefined;
    const item=entry as Record<string,unknown>;
    if(!id(item.id)||seen.has(item.id)||!id(item.booking_id)||
      typeof item.status!=="string"||!["pending","accepted","declined","expired","superseded"].includes(item.status)||
      typeof item.expires_at!=="string"||item.expires_at.length>40||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(item.expires_at))return undefined;
    seen.add(item.id);
    const expiry=Date.parse(item.expires_at),day=item.expires_at.slice(0,10);
    const midnight=Date.parse(day+"T00:00:00Z");
    if(!Number.isFinite(expiry)||!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==day)return undefined;
    if(item.status==="pending"&&expiry>now)latest=Math.max(latest,expiry);
  }
  return latest||null;
}

export function latestProposalExpiry(value:unknown,now:number):number|null {
  return readProposalExpiry(value,now)??null;
}


const proposalId=(value:unknown):value is string=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(value);
const displayText=(value:unknown):value is string=>typeof value==="string"&&value.length<=320&&!!value.trim();
const dateTime=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

function proposalSlot(value:unknown):value is ProposalSlot {
  if(!value||typeof value!=="object")return false;
  const slot=value as Record<string,unknown>;
  if(!proposalId(slot.id)||!proposalId(slot.tenant_id)||!dateTime(slot.starts_at)||!dateTime(slot.upper_finish)||
    !displayText(slot.timezone)||!displayText(slot.service)||!displayText(slot.business)||!displayText(slot.professional)||
    (slot.branch_name!=null&&!displayText(slot.branch_name)))return false;
  try{new Intl.DateTimeFormat("en-IN",{timeZone:slot.timezone});return true;}catch{return false;}
}

export function readCustomerProposals(value:unknown,now:number):Proposal[] {
  if(!Array.isArray(value)||readProposalExpiry(value,now)===undefined)throw new Error("Invalid proposal list.");
  return (value as Record<string,unknown>[]).map(row=>{
    if(!proposalSlot(row.current)||!proposalSlot(row.replacement)||row.current.tenant_id!==row.replacement.tenant_id){
      throw new Error("Invalid proposal appointment details.");
    }
    return row as unknown as Proposal;
  });
}

export function proposalReviewKey(proposal:Proposal):string {
  const slot=(row:ProposalSlot)=>[row.id,row.tenant_id,row.starts_at,row.upper_finish,row.timezone,
    row.service,row.business,row.professional,row.branch_name??null];
  return JSON.stringify([proposal.id,proposal.booking_id,proposal.expires_at,slot(proposal.current),slot(proposal.replacement)]);
}

// A decline changes the proposal status, not mutable display descriptions.
export function sameProposalIdentity(expected:Proposal,observed:Proposal):boolean {
  return expected.id===observed.id&&expected.booking_id===observed.booking_id&&
    expected.current.id===observed.current.id&&expected.current.tenant_id===observed.current.tenant_id&&
    expected.replacement.id===observed.replacement.id&&expected.replacement.tenant_id===observed.replacement.tenant_id&&
    Date.parse(expected.expires_at)===Date.parse(observed.expires_at);
}

export function readProposalAcceptanceReceipt(value:unknown,proposal:Proposal):Booking {
  const booking=readBookingHistory([value])?.[0];
  const target=proposal.replacement;
  if(!booking||booking.id===proposal.booking_id||booking.status!=="confirmed"||booking.source!=="self"||
    booking.slot.allocation!=="appointment"||booking.slot.id!==target.id||
    booking.slot.tenant_id!==target.tenant_id||booking.slot.timezone!==target.timezone||
    !dateTime(booking.slot.starts_at)||Date.parse(booking.slot.starts_at)!==Date.parse(target.starts_at))
    throw new Error("Unverified proposal acceptance receipt.");
  return booking;
}
