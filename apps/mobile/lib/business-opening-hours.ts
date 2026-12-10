const clockPattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export type PublishedHours = { timezone: string; rows: { weekday: number; opening: string; closing: string }[] };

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

/** The endpoint is scoped by business and the exact public branch name. */
export function branchOpeningHours(data: unknown, expectedBranch: string, now: number): PublishedHours | null {
  if (!Array.isArray(data) || data.length !== 1) return null;
  const branch = record(data[0]);
  if (!branch || branch.name !== expectedBranch || typeof branch.next_appointment !== "string"
    || !(Date.parse(branch.next_appointment) > now)) return null;
  return readHours(branch);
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
        typeof closes_at !== "string" || closes_at.length !== 5 || !clockPattern.test(closes_at) || opens_at >= closes_at) return null;
    rows.push({ weekday, opening: opens_at, closing: closes_at });
  }
  rows.sort((a, b) => a.weekday - b.weekday || (a.opening < b.opening ? -1 : a.opening > b.opening ? 1 : 0));
  let count = 0;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const previous = rows[index - 1];
    if (previous?.weekday !== row.weekday) {
      count = 1;
    } else if (++count > 2 || previous.closing > row.opening) {
      return null;
    }
  }
  return { timezone: profile.timezone, rows };
}
