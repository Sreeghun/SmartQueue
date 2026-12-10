import { localDate } from "./index.ts";
import type { Booking } from "./index.ts";

export type AppointmentQrMode = "now" | "appointment-day";
export type AppointmentQrCredential = {code:string;expires_at:string;valid_from?:string};
const dayMs=86400000;

export function appointmentQrMode(booking:Booking,now:number):AppointmentQrMode|null{
  if(!Number.isFinite(now)||booking.status!=="confirmed"||booking.source!=="self"
    ||booking.slot.allocation!=="appointment"||!Number.isFinite(Date.parse(booking.slot.starts_at)))return null;
  try{
    const today=localDate(new Date(now).toISOString(),booking.slot.timezone);
    const scheduled=localDate(booking.slot.starts_at,booking.slot.timezone);
    const days=(Date.parse(scheduled)-Date.parse(today))/dayMs;
    return days===0?"now":days>0&&days<=366?"appointment-day":null;
  }catch{return null;}
}

export function validAppointmentQr(value:AppointmentQrCredential,now:number,mode:AppointmentQrMode):boolean{
  if(!value||!/^Appointment [A-Za-z0-9_-]{43}$/.test(value.code))return false;
  const expires=Date.parse(value.expires_at);
  if(!Number.isFinite(now)||!(expires>now))return false;
  if(mode==="now")return value.valid_from===undefined&&expires-now<=305000;
  const from=Date.parse(value.valid_from??"");
  return from>now&&from-now<=367*dayMs&&expires>from&&expires-from<=27*3600000;
}
