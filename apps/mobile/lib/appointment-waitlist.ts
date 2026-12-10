import {calendarDays, localDate} from "../../../packages/schedule-client/index.ts";

export const waitlistPath = "/appointment-waitlist";
export const waitlistPageSize = 25;
export const waitlistOptionsPath = (after?: string) =>
  waitlistPath + "/options?limit=" + waitlistPageSize + (after ? "&after=" + encodeURIComponent(after) : "");
export const waitlistCancelPath = (entry: string) => waitlistPath + "/" + encodeURIComponent(entry) + "/cancel";
export const waitlistDays = (timezone: string, now = new Date()) => calendarDays(localDate(now.toISOString(), timezone), 31);

export const waitlistEntriesPath = (after?: string) =>
  waitlistPath + "?limit=" + waitlistPageSize + (after ? "&after=" + encodeURIComponent(after) : "");

export type WaitlistEntriesPage<T> = {items: T[]; next_after?: string | null};

export function waitlistEntryCursor<T extends {id: string}>(page: WaitlistEntriesPage<T>, after?: string) {
  const next = page.next_after;
  return typeof next === "string" && next !== after && next === page.items.at(-1)?.id &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(next) ? next : undefined;
}

export function appendWaitlistEntries<T extends {id: string}>(current: T[], page: T[]): T[] {
  const ids = new Set(current.map(row => row.id));
  return [...current, ...page.filter(row => {
    if (ids.has(row.id)) return false;
    ids.add(row.id);
    return true;
  })];
}

export type WaitlistOption = {service_id:string;business:string;service:string;timezone:string};
export type WaitlistEntry = {id:string;service_id:string;business:string;service:string;day:string;
  status:"waiting"|"cancelled"|"expired"|"fulfilled";version:number};

const uuid = (value:unknown):value is string => typeof value==="string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const label = (value:unknown):value is string => typeof value==="string" && !!value.trim();
const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value==="object" && !Array.isArray(value);
const unreadable = () => new Error("Could not read waitlist data.");

function items(payload:unknown):unknown[]{
  if(!record(payload)||!Array.isArray(payload.items)||payload.items.length>waitlistPageSize)throw unreadable();
  return payload.items;
}

export function readWaitlistOptions(payload:unknown):WaitlistOption[]{
  const seen=new Set<string>();
  return items(payload).map(row=>{
    if(!record(row)||!uuid(row.service_id)||!label(row.business)||!label(row.service)||!label(row.timezone)||seen.has(row.service_id))throw unreadable();
    new Intl.DateTimeFormat("en",{timeZone:row.timezone});
    seen.add(row.service_id);
    return {service_id:row.service_id,business:row.business,service:row.service,timezone:row.timezone};
  });
}

export function readWaitlistEntry(row:unknown):WaitlistEntry{
  if(!record(row)||!uuid(row.id)||!uuid(row.service_id)||!label(row.business)||!label(row.service)||
    typeof row.day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(row.day)||
    !Number.isFinite(Date.parse(row.day))||new Date(row.day).toISOString().slice(0,10)!==row.day||
    (row.status!=="waiting"&&row.status!=="cancelled"&&row.status!=="expired"&&row.status!=="fulfilled")||
    typeof row.version!=="number"||!Number.isSafeInteger(row.version)||row.version<1||row.version>2147483647)throw unreadable();
  return {id:row.id,service_id:row.service_id,business:row.business,service:row.service,day:row.day,status:row.status,version:row.version};
}

export function readWaitlistEntries(payload:unknown,after?:string):WaitlistEntriesPage<WaitlistEntry>{
  const parsed=items(payload).map(readWaitlistEntry);
  if(!record(payload)||new Set(parsed.map(row=>row.id)).size!==parsed.length)throw unreadable();
  const next=payload.next_after;
  if(next!==null&&next!==undefined&&(!uuid(next)||next===after||next!==parsed.at(-1)?.id))throw unreadable();
  return {items:parsed,next_after:next};
}
