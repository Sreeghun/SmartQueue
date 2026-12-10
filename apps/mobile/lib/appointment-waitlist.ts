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
