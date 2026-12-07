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
