import qrCode from "qrcode-generator";
import {localDate} from "../../../packages/schedule-client/index.ts";
import {validAppointmentQr} from "../../../packages/schedule-client/appointment-qr.ts";
import type {AppointmentQrCredential,AppointmentQrMode} from "../../../packages/schedule-client/appointment-qr.ts";
import type {Booking} from "../../../packages/schedule-client/index.ts";

export type Credential = {code: string; expires_at: string};
export function eligibleForCheckIn(booking: Booking, now: number): boolean {
  return booking.status === "confirmed" && booking.source === "self" && booking.slot.allocation === "appointment"
    && localDate(booking.slot.starts_at, booking.slot.timezone)
      === localDate(new Date(now).toISOString(), booking.slot.timezone);
}
export function activeCredential(value: Credential, now: number): boolean {
  const expiry = Date.parse(value.expires_at);
  return /^Appointment [A-Za-z0-9_-]{43}$/.test(value.code) && expiry > now && expiry - now <= 305000;
}

export function qrRuns(value: string) {
  const qr = qrCode(0, "M");
  qr.addData(value);
  qr.make();
  const cells = qr.getModuleCount();
  const runs: {row:number; column:number; length:number}[] = [];
  for (let row = 0; row < cells; row++) {
    let column = 0;
    while (column < cells) {
      if (!qr.isDark(row, column)) { column++; continue; }
      const start = column++;
      while (column < cells && qr.isDark(row, column)) column++;
      runs.push({row:row+4, column:start+4, length:column-start});
    }
  }
  return {size:cells+8,runs};
}


const timestamp=(value:unknown):value is string=>typeof value==="string"&&value.length<=40&&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));

export function readCheckInCredential(value:unknown,now:number,mode:AppointmentQrMode,startsAt:string,timezone:string):AppointmentQrCredential|null {
  if(!value||typeof value!=="object")return null;
  const row=value as Record<string,unknown>;
  if(typeof row.code!=="string"||!timestamp(row.expires_at)||
    (row.valid_from!==undefined&&!timestamp(row.valid_from))||!timestamp(startsAt))return null;
  const credential={code:row.code,expires_at:row.expires_at,valid_from:row.valid_from};
  if(!validAppointmentQr(credential,now,mode))return null;
  try{
    const day=localDate(startsAt,timezone);
    if(mode==="now")return localDate(new Date(now).toISOString(),timezone)===day?credential:null;
    if(!credential.valid_from||localDate(credential.valid_from,timezone)!==day)return null;
    const finalInstant=new Date(Date.parse(credential.expires_at)-1).toISOString();
    return localDate(finalInstant,timezone)===day?credential:null;
  }catch{return null;}
}


// AppState remains active under the Android notification shade. Focus alone
// unblocks a later explicit action; it must never issue or restore a code.
export function watchAndroidQrFocus(
  subscribe:(event:"blur"|"focus",callback:()=>void)=>{remove:()=>void},
  blurred:{current:boolean},clearPrivateCode:()=>void,
):()=>void {
  const blur=subscribe("blur",()=>{blurred.current=true;clearPrivateCode();});
  const focus=subscribe("focus",()=>{blurred.current=false;});
  return ()=>{blur.remove();focus.remove();};
}
