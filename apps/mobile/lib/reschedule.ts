import type { Booking } from "../../../packages/schedule-client/index";

export function canReschedule(booking: Booking, now: number): boolean {
  return booking.status === "confirmed" && booking.source === "self" &&
    booking.slot.allocation === "appointment" && Date.parse(booking.slot.starts_at) > now;
}

export function mobileRescheduleRequest(booking: Booking, slotId: string, clearDeadline: boolean, acceptRisk: boolean) {
  return {
    path: "/schedule/bookings/" + encodeURIComponent(booking.id) + "/reschedule",
    body: {slot_id:slotId, expected_version:booking.version, accept_risk:acceptRisk,
      ...(clearDeadline ? {deadline:null} : {})},
  };
}
