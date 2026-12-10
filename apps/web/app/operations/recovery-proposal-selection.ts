/** Recovery options are short-lived read hints. They never authorize a write. */
export type RecoveryProposalSelection={
  tenant:string;sessionRef:string;bookingId:string;bookingVersion:number;
  slotId:string;startsAt:string;day:string;receivedAt:number;expiresAt:number;incidentId?:string;
};
type BookingRow={id:string;version:number;status:string;source:string;slot:{
  id:string;tenant_id:string;timezone:string;allocation:string;starts_at:string;service_id?:string;service:string;
}};
type StaffView={tenant:{id:string;role:string;timezone:string;status?:string};session:{session_id:string;can_use_operations:boolean;expires_at:string};bookings:readonly BookingRow[]};
type Suggestion={slot_id:string;starts_at:string};
type Replacement={id:string;tenant_id:string;timezone:string;allocation:string;starts_at:string;service_id?:string;service:string;available:boolean;published:boolean};
const ttl=60_000;
export function recoveryDay(instant:string,timezone:string):string|null{
  try{
    const timestamp=Date.parse(instant);
    if(!timezone||!Number.isFinite(timestamp))return null;
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(timestamp);
    const part=(name:string)=>parts.find(p=>p.type===name)?.value??"";
    return `${part("year")}-${part("month")}-${part("day")}`;
  }catch{return null;}
}
export function makeRecoverySelection(booking:BookingRow,tenant:string,sessionRef:string,timezone:string,
  option:Suggestion,receivedAt:number,now:number):RecoveryProposalSelection|null{
  const day=recoveryDay(option.starts_at,timezone);
  const expiresAt=Math.min(receivedAt+ttl,Date.parse(option.starts_at),Date.parse(booking.slot.starts_at));
  if(!tenant||!sessionRef||!booking.id||!option.slot_id||option.slot_id===booking.slot.id||
    booking.slot.tenant_id!==tenant||booking.slot.timezone!==timezone||
    booking.status!=="confirmed"||booking.source!=="self"||booking.slot.allocation!=="appointment"||
    !Number.isSafeInteger(booking.version)||booking.version<1||!day||
    !Number.isFinite(receivedAt)||receivedAt>now||!(expiresAt>now))return null;
  return {tenant,sessionRef,bookingId:booking.id,bookingVersion:booking.version,
    slotId:option.slot_id,startsAt:option.starts_at,day,receivedAt,expiresAt};
}
export function currentRecoveryBooking<T extends BookingRow>(selection:RecoveryProposalSelection|null,
  view:StaffView&{bookings:readonly T[]},now:number):T|null{
  if(!selection||!view.session.can_use_operations||!(Date.parse(view.session.expires_at)>now)||
    view.session.session_id!==selection.sessionRef||view.tenant.id!==selection.tenant||
    view.tenant.status!=="active"||!["owner","manager","receptionist"].includes(view.tenant.role))return null;
  const matches=view.bookings.filter(booking=>booking.id===selection.bookingId&&booking.version===selection.bookingVersion);
  if(matches.length!==1)return null;
  const booking=matches[0] as T;
  const expected=makeRecoverySelection(booking,view.tenant.id,view.session.session_id,view.tenant.timezone,
    {slot_id:selection.slotId,starts_at:selection.startsAt},selection.receivedAt,now);
  return expected&&expected.day===selection.day&&expected.expiresAt===selection.expiresAt?booking:null;
}
export function replacementMatchesRecovery(row:Replacement,selection:RecoveryProposalSelection,booking:BookingRow,now:number):boolean{
  const expected=makeRecoverySelection(booking,selection.tenant,selection.sessionRef,booking.slot.timezone,
    {slot_id:selection.slotId,starts_at:selection.startsAt},selection.receivedAt,now);
  return Boolean(expected&&expected.bookingId===selection.bookingId&&expected.bookingVersion===selection.bookingVersion&&
    expected.day===selection.day&&expected.expiresAt===selection.expiresAt&&
    row.id===selection.slotId&&row.tenant_id===selection.tenant&&row.timezone===booking.slot.timezone&&
    row.allocation==="appointment"&&row.published===true&&row.available===true&&
    (row.service_id??row.service)===(booking.slot.service_id??booking.slot.service)&&
    Date.parse(row.starts_at)===Date.parse(selection.startsAt)&&recoveryDay(row.starts_at,row.timezone)===selection.day);
}
