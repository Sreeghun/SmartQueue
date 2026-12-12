import type {Booking} from "../../../packages/schedule-client/index";
import {activeAppointment} from "../../../packages/schedule-client/appointment-history.ts";

function priority(status:string):number {
  return status==="serving"?0:status==="checked_in"?1:2;
}

export function homeAppointment(bookings:readonly Booking[]):Booking|undefined {
  return bookings.filter(booking=>activeAppointment(booking.status)).sort((left,right)=>{
    const order=priority(left.status)-priority(right.status);
    if(order)return order;
    const leftStart=Date.parse(left.slot.starts_at),rightStart=Date.parse(right.slot.starts_at);
    if(Number.isFinite(leftStart)&&Number.isFinite(rightStart))return leftStart-rightStart||left.id.localeCompare(right.id);
    return Number.isFinite(leftStart)?-1:Number.isFinite(rightStart)?1:left.id.localeCompare(right.id);
  })[0];
}
