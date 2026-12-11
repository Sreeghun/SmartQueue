import type { Slot } from "../../../packages/schedule-client/index";
import { readBookingHistory } from "./history-response.ts";

export function readSingleBookingReceipt(value:unknown,slot:Slot,deadline:string|null,dependentId?:string){
  const booking=readBookingHistory([value])?.[0];
  const sameDeadline=deadline===null?booking?.deadline===null:
    typeof booking?.deadline==="string"&&Date.parse(booking.deadline)===Date.parse(deadline);
  if(!booking||booking.source!=="self"||booking.status!=="confirmed"||booking.slot.allocation!=="appointment"||
    booking.slot.id!==slot.id||booking.slot.tenant_id!==slot.tenant_id||
    (booking.slot.service_id??null)!==(slot.service_id??null)||
    Date.parse(booking.slot.starts_at)!==Date.parse(slot.starts_at)||!sameDeadline||
    (dependentId?booking.dependent?.id!==dependentId:booking.dependent!=null))
    throw new Error("Booking receipt could not be verified.");
  return booking;
}
