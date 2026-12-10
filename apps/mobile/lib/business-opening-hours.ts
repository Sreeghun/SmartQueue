const dayMinutes = 24 * 60;
const weekMinutes = 7 * dayMinutes;
const clockPattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

type HoursInterval = { weekday: number; opening: string; closing: string };
export type PublishedHours = { timezone: string; rows: HoursInterval[]; publicAddress?: string; nextAppointment?: string };

export function openingIntervalLabel({ opening, closing }: HoursInterval): string {
  return `${opening}–${closing}${closing < opening ? " (next day)" : ""}`;
}

function clockMinutes(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function zone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try { new Intl.DateTimeFormat("en-IN", { timeZone: value }); return true; } catch { return false; }
}

export function businessOpeningHours(data: unknown, expectedBusiness: string): PublishedHours | null {
  const profile = record(data);
  return profile?.id === expectedBusiness ? readHours(profile) : null;
}

function address(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 240 ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return undefined;
  return value.trim() || undefined;
}

const appointmentClock=/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
export const branchHintLifetime=60_000;

/** The endpoint is scoped by business and the exact public branch name. */
export function branchOpeningHours(data: unknown, expectedBranch: string, now: number): PublishedHours | null {
  if (!Array.isArray(data) || data.length !== 1) return null;
  const branch = record(data[0]);
  if (!branch || branch.name !== expectedBranch || typeof branch.next_appointment !== "string"
    || !appointmentClock.test(branch.next_appointment)||!(Date.parse(branch.next_appointment) > now)) return null;
  const civilDate=branch.next_appointment.slice(0,10);
  const civilMidnight=Date.parse(civilDate);
  if(!Number.isFinite(civilMidnight)||new Date(civilMidnight).toISOString().slice(0,10)!==civilDate)return null;
  const hours = readHours(branch);
  const publicAddress = address(branch.public_address);
  return hours ? {...hours,nextAppointment:branch.next_appointment,...(publicAddress?{publicAddress}:{})} : null;
}

export function branchHintDeadline(nextAppointment:string,receivedAt:number):number{
  return Math.min(Date.parse(nextAppointment),receivedAt+branchHintLifetime);
}

function readHours(profile: Record<string, unknown>): PublishedHours | null {
  if (!zone(profile.timezone)) return null;
  if (profile.opening_hours === undefined) return { timezone: profile.timezone, rows: [] };
  if (!Array.isArray(profile.opening_hours) || profile.opening_hours.length > 14) return null;
  const rows: PublishedHours["rows"] = [];
  for (const raw of profile.opening_hours) {
    const row = record(raw);
    if (!row) return null;
    const { weekday, opens_at, closes_at } = row;
    if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
        typeof opens_at !== "string" || opens_at.length !== 5 || !clockPattern.test(opens_at) ||
        typeof closes_at !== "string" || closes_at.length !== 5 || !clockPattern.test(closes_at) || opens_at === closes_at) return null;
    rows.push({ weekday, opening: opens_at, closing: closes_at });
  }
  rows.sort((a, b) => a.weekday - b.weekday || (a.opening < b.opening ? -1 : a.opening > b.opening ? 1 : 0));
  const startsPerDay = Array<number>(7).fill(0);
  let firstStart: number | undefined;
  let previousEnd = -1;
  for (const row of rows) {
    const dayStart = row.weekday * dayMinutes;
    const start = dayStart + clockMinutes(row.opening);
    if (++startsPerDay[row.weekday] > 2 || start < previousEnd) return null;
    firstStart ??= start;
    previousEnd = dayStart + clockMinutes(row.closing) + (row.closing < row.opening ? dayMinutes : 0);
  }
  // The repeating local week must also be disjoint across Sunday into Monday.
  if (firstStart !== undefined && previousEnd > firstStart + weekMinutes) return null;
  return { timezone: profile.timezone, rows };
}
