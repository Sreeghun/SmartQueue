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

test("waitlist reads only accept complete pages with actionable identifiers", async () => {
  const {readWaitlistOptions,readWaitlistEntries,readWaitlistEntry}=await import("../lib/appointment-waitlist.ts");
  const id="ab123456-1234-4234-8234-123456789abc";
  const option={service_id:id,business:"Synthetic Studio",service:"Consultation",timezone:"Asia/Kolkata"};
  const entry={id,service_id:id,business:option.business,service:option.service,day:"2027-01-15",status:"waiting",version:1};
  assert.deepEqual(readWaitlistOptions({items:[option]}),[option]);
  assert.deepEqual(readWaitlistEntries({items:[],next_after:null}),{items:[],next_after:null});
  assert.deepEqual(readWaitlistEntries({items:[entry],next_after:id}),{items:[entry],next_after:id});
  assert.throws(()=>readWaitlistOptions({items:[{...option,timezone:"Invalid/Zone"}]}));
  for(const value of [null,{items:[null]},{items:[entry,entry]},{items:[entry],next_after:"bad"},
    {items:[{...entry,day:"2027-02-30"}]},{items:[{...entry,version:0}]}]){
    assert.throws(()=>readWaitlistEntries(value));
  }
  assert.throws(()=>readWaitlistEntries({items:[entry],next_after:id},id));
  assert.throws(()=>readWaitlistEntry({...entry,status:"unknown"}));
});
