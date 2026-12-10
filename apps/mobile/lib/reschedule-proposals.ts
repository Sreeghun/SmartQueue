import type {Booking,Slot} from "../../../packages/schedule-client/index";

export type Proposal={id:string;booking_id:string;current:Slot;replacement:Slot;expires_at:string;status:"pending"|"accepted"|"declined"|"expired"|"superseded"};
export const proposalPath="/schedule/reschedule-proposals";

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
