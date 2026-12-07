import {calendarDays, localDate} from "../../../packages/schedule-client/index.ts";

export const waitlistPath = "/appointment-waitlist";
export const waitlistPageSize = 25;
export const waitlistOptionsPath = (after?: string) =>
  waitlistPath + "/options?limit=" + waitlistPageSize + (after ? "&after=" + encodeURIComponent(after) : "");
export const waitlistCancelPath = (entry: string) => waitlistPath + "/" + encodeURIComponent(entry) + "/cancel";
export const waitlistDays = (timezone: string, now = new Date()) => calendarDays(localDate(now.toISOString(), timezone), 31);
