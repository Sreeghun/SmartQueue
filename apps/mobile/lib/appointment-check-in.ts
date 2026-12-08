import qrCode from "qrcode-generator";
import {localDate} from "../../../packages/schedule-client/index.ts";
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
