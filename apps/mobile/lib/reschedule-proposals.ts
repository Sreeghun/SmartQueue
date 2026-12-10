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

// Updates needs only the status and expiry. No appointment details are shown here.
export function latestProposalExpiry(value:unknown,now:number):number|null {
  if(!Array.isArray(value))return null;
  let latest=0;
  for(const item of value){
    if(!item||typeof item!=="object"||typeof item.id!=="string"||!item.id||
      typeof item.booking_id!=="string"||!item.booking_id||
      !["pending","accepted","declined","expired","superseded"].includes(item.status)||
      typeof item.expires_at!=="string"||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(item.expires_at))return null;
    const expiry=Date.parse(item.expires_at);
    if(!Number.isFinite(expiry))return null;
    if(item.status==="pending"&&expiry>now)latest=Math.max(latest,expiry);
  }
  return latest||null;
}
