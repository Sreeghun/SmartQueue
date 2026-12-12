import assert from "node:assert/strict";
import { test } from "node:test";
import { canAddGroupAppointment, groupBookingInput } from "../lib/group-booking.ts";

function draft(id, dependentId, overrides = {}) {
  return {
    slot: {
      id,
      tenant_id: "test-business",
      available: true,
      published: true,
      allocation: "appointment",
      starts_at: "2026-12-10T08:00:00Z",
      ...overrides,
    },
    dependentId,
  };
}

test("a mobile group basket only accepts distinct available slots from one business", () => {
  const rows = [draft("first")];
  assert.equal(canAddGroupAppointment(rows, draft("second", "profile")), true);
  assert.equal(canAddGroupAppointment(rows, draft("first")), false);
  assert.equal(canAddGroupAppointment(rows, draft("foreign", undefined, { tenant_id: "other-business" })), false);
  assert.equal(canAddGroupAppointment(rows, draft("unavailable", undefined, { available: false })), false);
  assert.equal(canAddGroupAppointment(rows, draft("unpublished", undefined, { published: false })), false);
  assert.equal(canAddGroupAppointment(rows, draft("reserve", undefined, { allocation: "walk_in" })), false);
  const five = Array.from({ length: 5 }, (_, i) => draft(String(i)));
  assert.equal(canAddGroupAppointment(five, draft("sixth")), false);
});

test("checkout sends ordered slot and attendee IDs with an absolute deadline", () => {
  const rows = [draft("first"), draft("second", "profile")];
  assert.deepEqual(groupBookingInput(rows, "2026-12-10T14:30:00+05:30", true), {
    items: [
      { slot_id: "first", dependent_id: null },
      { slot_id: "second", dependent_id: "profile" },
    ],
    deadline: "2026-12-10T09:00:00.000Z",
    accept_risk: true,
  });
  assert.equal(groupBookingInput(rows, "", false).deadline, null);
  assert.throws(() => groupBookingInput(rows, "2026-12-10T14:30:00", false), /timezone offset/);
  assert.throws(() => groupBookingInput(rows, "2026-12-10T08:00:00Z", false), /after every appointment/);
});

test("group availability requires the complete ordered requested slots and deadline",async()=>{
  const {readGroupBookingPreview}=await import("../lib/group-booking.ts");
  const deadline="2026-12-10T09:00:00Z",end="2026-12-10T08:30:00Z";
  const details={business:"Sample business",category:"salon",professional:"Sample professional",
    service:"Sample service",specialty:"",timezone:"UTC",branch_name:"Sample branch",duration_min:30,
    buffer_min:0,ends_at:end,estimated_start:"2026-12-10T08:00:00Z",estimated_finish:end,upper_finish:end};
  const items=[draft("first",undefined,details),draft("second","sample-profile",details)];
  const slots=items.map(item=>item.slot);
  const preview={slots,estimated_finish:end,upper_finish:end,deadline,risk:"on_track"};
  assert.equal(readGroupBookingPreview(preview,items,deadline),preview);
  assert.equal(readGroupBookingPreview({...preview,slots:slots.slice(0,1)},items,deadline),null);
  assert.equal(readGroupBookingPreview({...preview,slots:[slots[1],slots[0]]},items,deadline),null);
  assert.equal(readGroupBookingPreview({...preview,slots:[slots[0],{...slots[1],branch_name:"Another branch"}]},items,deadline),null);
  assert.equal(readGroupBookingPreview({...preview,estimated_finish:"unreadable"},items,deadline),null);
  assert.equal(readGroupBookingPreview({...preview,deadline:null},items,deadline),null);
  assert.equal(readGroupBookingPreview({...preview,risk:"none"},items,deadline),null);
});
