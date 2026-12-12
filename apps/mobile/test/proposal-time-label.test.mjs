import assert from "node:assert/strict";
import {test} from "node:test";
import {formatProposalTime} from "../lib/reschedule-proposals.ts";

test("proposal labels display the booked date, clock, offset and named business timezone",()=>{
  assert.match(formatProposalTime("2026-12-11T10:00:00Z","UTC"),/11 Dec 2026.*10:00 am GMT(?:\+0)? \(UTC\)/i);
  assert.match(formatProposalTime("2026-12-11T11:00:00Z","Asia/Kolkata"),/11 Dec 2026.*4:30 pm GMT\+5:30 \(Asia\/Kolkata\)/i);
});
test("the offset distinguishes two instances of a repeated local hour",()=>{
  assert.match(formatProposalTime("2026-11-01T05:30:00Z","America/New_York"),/1:30 am GMT-4 \(America\/New_York\)/i);
  assert.match(formatProposalTime("2026-11-01T06:30:00Z","America/New_York"),/1:30 am GMT-5 \(America\/New_York\)/i);
});
