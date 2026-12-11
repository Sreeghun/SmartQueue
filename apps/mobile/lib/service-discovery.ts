import {estimatedFinishCutoff, fitsEstimatedFinish, localClockPattern} from "../../../packages/schedule-client/finish-filter.ts";
import {localDate} from "../../../packages/schedule-client/index.ts";
import type {Slot} from "../../../packages/schedule-client/index.ts";
import {isVisitDay} from "../../../packages/schedule-client/visit-day-filter.ts";

export const SERVICE_SEARCH_MAX_LENGTH = 80;
export const serviceFilterText = (value: string) =>
  Array.from(value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD")).slice(0, SERVICE_SEARCH_MAX_LENGTH).join("").trim();

export function withServiceFilter(path: string, value: string) {
  const query = serviceFilterText(value);
  return query ? path + (path.includes("?") ? "&" : "?") + "service=" + encodeURIComponent(query) : path;
}


export const LOCALITY_SEARCH_MAX_LENGTH = 200;
export const localityFilterText = (value: string) =>
  Array.from(value.replace(/\u0000/g, "").replace(/[\uD800-\uDFFF]/gu, "\uFFFD"))
    .slice(0, LOCALITY_SEARCH_MAX_LENGTH).join("").trim();

export function withDiscoveryFilters(path: string, service: string, locality: string) {
  const route = withServiceFilter(path, service);
  const text = localityFilterText(locality);
  return text ? route + (route.includes("?") ? "&" : "?") + "locality=" + encodeURIComponent(text) : route;
}

export function discoveryFinishClock(day: string, input: string) {
  const clock = input.trim();
  if (!clock) return {clock:"",error:""};
  if (!isVisitDay(day)) return {clock:"",error:"Apply a visit date before using a finish-by time."};
  if (!localClockPattern.test(clock)) return {clock:"",error:"Enter a valid 24-hour time, such as 14:30."};
  return {clock,error:""};
}

export function discoveryFinishParam(day: string, input: string): string {
  const {clock}=discoveryFinishClock(day,input);
  return clock ? "&finish_by="+encodeURIComponent(clock) : "";
}

export function matchesDiscoveryFinish(slot: Slot, day: string, clock: string): boolean {
  if (!slot || !isVisitDay(day) || !localClockPattern.test(clock) ||
    slot.published!==true || slot.allocation!=="appointment" || !slot.timezone) return false;
  try {
    const cutoff=estimatedFinishCutoff(day,clock,slot.timezone);
    return cutoff!==null && localDate(slot.starts_at,slot.timezone)===day && fitsEstimatedFinish(slot,cutoff);
  } catch {
    return false;
  }
}


/** A retry for the same URL must not make the previous read eligible again. */
export function currentDiscoverySearch<T extends {query:string;sequence:number}>(snapshot:T|null,query:string,sequence:number):T|null {
  return snapshot?.query===query&&snapshot.sequence===sequence?snapshot:null;
}
