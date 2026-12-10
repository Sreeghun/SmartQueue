import {test} from "node:test";
import assert from "node:assert/strict";
import {waitlistCancelPath, waitlistOptionsPath, waitlistDays, waitlistEntriesPath, waitlistEntryCursor, appendWaitlistEntries} from "../lib/appointment-waitlist.ts";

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

test("private entries have a page size of 25 and a separate opaque continuation from service options", () => {
  assert.equal(waitlistEntriesPath(), "/appointment-waitlist?limit=25");
  const entries = new URL(waitlistEntriesPath("id&limit=100"), "https://winterfell.test");
  assert.deepEqual([...entries.searchParams], [["limit","25"],["after","id&limit=100"]]);
  assert.equal(entries.pathname, "/appointment-waitlist");
});

test("cursor advances only from the last entry with a valid new UUID", () => {
  const id = "ab123456-1234-4234-8234-123456789abc";
  const items = [{id}];
  assert.equal(waitlistEntryCursor({items, next_after: id}), id);
  assert.equal(waitlistEntryCursor({items, next_after: id}, id), undefined);
  for (const next_after of [undefined, null, "arbitrary", "cd123456-1234-4234-8234-123456789abc"])
    assert.equal(waitlistEntryCursor({items, next_after}), undefined);
});

test("append preserves order and removes duplicates without replacing rows already read", () => {
  const first = {id:"original",status:"waiting"};
  const older = {id:"older",status:"expired"};
  assert.deepEqual(appendWaitlistEntries([first], [{id:first.id,status:"expired"},older,older]), [first,older]);
});
