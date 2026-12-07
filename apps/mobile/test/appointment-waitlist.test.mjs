import {test} from "node:test";
import assert from "node:assert/strict";
import {waitlistCancelPath, waitlistOptionsPath, waitlistDays} from "../lib/appointment-waitlist.ts";

test("waitlist spans the business-local date through day 30 across month boundaries", () => {
  const now = new Date("2026-12-31T22:00:00Z");
  const days = waitlistDays("Asia/Kolkata", now);
  assert.equal(days.length, 31);
  assert.equal(days[0], "2027-01-01");
  assert.equal(days.at(-1), "2027-01-31");
  assert.equal(waitlistDays("America/Los_Angeles", now)[0], "2026-12-31");
});

test("pagination cursor and cancellation identifier cannot add new path or query segments", () => {
  const options = new URL(waitlistOptionsPath("id&limit=100"), "https://winterfell.test");
  assert.deepEqual([...options.searchParams], [["limit","25"],["after","id&limit=100"]]);
  assert.equal(waitlistCancelPath("abc/def"), "/appointment-waitlist/abc%2Fdef/cancel");
});
