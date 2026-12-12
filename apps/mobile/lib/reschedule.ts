import type { Booking, Slot } from "../../../packages/schedule-client/index";

import {readSingleBookingReceipt} from "./booking-receipt.ts";

export function canReschedule(booking: Booking, now: number): boolean {
  return booking.status === "confirmed" && booking.source === "self" &&
    booking.slot.allocation === "appointment" && Date.parse(booking.slot.starts_at) > now;
}

export function mobileRescheduleRequest(booking: Booking, slotId: string, deadline: string | null | undefined, acceptRisk: boolean) {
  return {
    path: "/schedule/bookings/" + encodeURIComponent(booking.id) + "/reschedule",
    body: {slot_id:slotId, expected_version:booking.version, accept_risk:acceptRisk,
      ...(deadline === undefined ? {} : {deadline})},
  };
}


export function readMobileRescheduleReceipt(value:unknown,original:Booking,replacement:Slot,deadline:string|null|undefined):Booking{
  const expectedDeadline=deadline===undefined?original.deadline??null:deadline;
  const next=readSingleBookingReceipt(value,replacement,expectedDeadline,original.dependent?.id);
  if(next.id===original.id||next.token_number===original.token_number||next.slot.timezone!==replacement.timezone)
    throw new Error("Replacement receipt could not be verified.");
  return next;
}
