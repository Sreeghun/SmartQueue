import test from "node:test";
import assert from "node:assert/strict";
import qrCode from "qrcode-generator";
import {activeCredential, eligibleForCheckIn, qrRuns} from "../lib/appointment-check-in.ts";

const now = Date.parse("2026-12-08T20:30:00Z"); // Dec 9 at the business.
const code = "Appointment " + "a".repeat(43);
const confirmed = {
  status: "confirmed", source: "self",
  slot: {allocation: "appointment", starts_at: "2026-12-09T04:00:00Z", timezone: "Asia/Kolkata"},
};

test("only a confirmed customer appointment on the business-local date can show the QR", () => {
  assert.equal(eligibleForCheckIn(confirmed, now), true);
  assert.equal(eligibleForCheckIn(confirmed, now - 3 * 3600000), false);
  assert.equal(eligibleForCheckIn({...confirmed,status:"checked_in"}, now), false);
  assert.equal(eligibleForCheckIn({...confirmed,status:"cancelled"}, now), false);
  assert.equal(eligibleForCheckIn({...confirmed,slot:{...confirmed.slot,allocation:"walk_in"}}, now), false);
});

test("expired, overlong and wrong-purpose credentials stay hidden", () => {
  const expiry = (delta) => new Date(now + delta).toISOString();
  assert.equal(activeCredential({code,expires_at:expiry(300000)}, now), true);
  assert.equal(activeCredential({code,expires_at:expiry(0)}, now), false);
  assert.equal(activeCredential({code,expires_at:expiry(600000)}, now), false);
  assert.equal(activeCredential({code:code.replace("Appointment","Ticket"),expires_at:expiry(300000)}, now), false);
});

test("native drawing matches QR modules and preserves the full white quiet zone", () => {
  const expected = qrCode(0, "M");
  expected.addData(code);
  expected.make();
  const {size,runs} = qrRuns(code);
  assert.equal(size, expected.getModuleCount() + 8);
  const drawn = new Set(runs.flatMap(({row,column,length}) =>
    Array.from({length}, (_,dx) => row*size+column+dx)));
  for(let row=0;row<size;row++)for(let column=0;column<size;column++){
    const inset=row>=4&&row<size-4&&column>=4&&column<size-4;
    assert.equal(drawn.has(row*size+column), inset&&expected.isDark(row-4,column-4));
  }
});
