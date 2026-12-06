import assert from "node:assert/strict";
import test from "node:test";
import { describeToken, mockToken } from "../lib/mock-token.ts";

test("describes the position and wait range of the synthetic token", () => {
  assert.deepEqual(describeToken(mockToken), { queuePosition: "Queue position 4", estimate: "Estimated wait 15–25 minutes" });
});

test("represents unavailable estimates and preserves zero", () => {
  assert.deepEqual(
    describeToken({ position: null, estimated_wait_min: null, estimated_wait_max: null }),
    { queuePosition: "Queue position unavailable", estimate: "Wait estimate unavailable" },
  );
  assert.equal(describeToken({ position: 0, estimated_wait_min: 0, estimated_wait_max: 0 }).queuePosition, "Queue position 0");
});
