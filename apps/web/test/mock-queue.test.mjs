import assert from "node:assert/strict";
import test from "node:test";
import { filterTokens, formatEstimate, mockTokens } from "../lib/mock-queue.ts";

test("filters by display number without changing the fixture", () => {
  assert.deepEqual(filterTokens(mockTokens, " a039 "), [mockTokens[1]]);
  assert.equal(filterTokens(mockTokens, "").length, 3);
  assert.deepEqual(filterTokens(mockTokens, "a043"), []);
});

test("displays an estimate range or an unavailable state", () => {
  assert.equal(formatEstimate(mockTokens[0]), "Unavailable");
  assert.equal(formatEstimate(mockTokens[1]), "5–10 min");
});
