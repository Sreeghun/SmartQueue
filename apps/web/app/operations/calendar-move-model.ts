import {currentRecoveryBooking,makeRecoverySelection,replacementMatchesRecovery}
  from "./recovery-proposal-selection.ts";
import type {RecoveryProposalSelection} from "./recovery-proposal-selection.ts";

type Booking = Parameters<typeof makeRecoverySelection>[0];
type Replacement = Parameters<typeof replacementMatchesRecovery>[0];
type Staff = Parameters<typeof currentRecoveryBooking>[1];
export type MoveSource = {id:string;version:number};
type View = Omit<Staff,"bookings">;

export function moveSource<T extends Booking>(source:MoveSource|null,view:View,bookings:readonly T[],now:number):T|null {
  if(!source||!view.session.can_use_operations||!(Date.parse(view.session.expires_at)>now)
    ||view.tenant.status!=="active"||!["owner","manager","receptionist"].includes(view.tenant.role))return null;
  const matching=bookings.filter(row=>row.id===source.id);
  if(matching.length!==1)return null;
  const row=matching[0];
  return row.version===source.version&&Number.isSafeInteger(row.version)&&row.version>=1
    &&row.slot.tenant_id===view.tenant.id&&row.slot.timezone===view.tenant.timezone
    &&row.source==="self"&&row.status==="confirmed"&&row.slot.allocation==="appointment"
    &&Date.parse(row.slot.starts_at)>now?row:null;
}

export function calendarMoveHint<T extends Booking>(source:MoveSource|null,view:View,bookings:readonly T[],
  target:Replacement,day:string,now:number):RecoveryProposalSelection|null {
  const booking=moveSource(source,view,bookings,now);
  if(!booking)return null;
  const hint=makeRecoverySelection(booking,view.tenant.id,view.session.session_id,view.tenant.timezone,
    {slot_id:target.id,starts_at:target.starts_at},now,now);
  return hint&&hint.day===day&&replacementMatchesRecovery(target,hint,booking,now)?hint:null;
}
