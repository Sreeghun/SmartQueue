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
