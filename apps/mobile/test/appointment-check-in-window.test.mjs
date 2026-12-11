import assert from "node:assert/strict";
import test from "node:test";
import {readCheckInCredential} from "../lib/appointment-check-in.ts";

const code="Appointment "+"a".repeat(43);
const zone="Asia/Kolkata";
const booked="2026-12-12T08:00:00Z";
const now=Date.parse("2026-12-10T06:00:00Z");
const ahead={code,valid_from:"2026-12-11T18:30:00Z",expires_at:"2026-12-12T18:30:00Z"};

test("advance QR is private unless the validity window belongs to the business-local appointment date",()=>{
  assert.deepEqual(readCheckInCredential(ahead,now,"appointment-day",booked,zone),ahead);
  assert.equal(readCheckInCredential({...ahead,valid_from:"2026-12-10T18:30:00Z",expires_at:"2026-12-11T18:30:00Z"},now,"appointment-day",booked,zone),null);
  assert.equal(readCheckInCredential({...ahead,expires_at:"2026-12-12T18:30:01Z"},now,"appointment-day",booked,zone),null);
  assert.equal(readCheckInCredential({...ahead,code:[code]},now,"appointment-day",booked,zone),null);
});

test("same-day QR accepts a shorter bounded duration and rejects the same response for another appointment date",()=>{
  const current={code,expires_at:"2026-12-12T07:01:30Z"};
  const received=Date.parse("2026-12-12T07:00:00Z");
  assert.equal(readCheckInCredential(current,received,"now",booked,zone)?.expires_at,current.expires_at);
  assert.equal(readCheckInCredential(current,received,"now","2026-12-13T08:00:00Z",zone),null);
  assert.equal(readCheckInCredential({...current,expires_at:null},received,"now",booked,zone),null);
});
