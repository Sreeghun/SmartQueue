import {test} from "node:test";
import assert from "node:assert/strict";
import {businessProfilePath, firstAvailabilityPath, favoritePath} from "../lib/saved-paths.ts";

test("saved-business discovery confines availability to the selected tenant", () => {
  const route = new URL(firstAvailabilityPath("demo&tenant_id=other"), "https://winterfell.test");
  assert.equal(route.pathname, "/schedule/catalog");
  assert.deepEqual([...route.searchParams], [["limit","1"],["tenant_id","demo&tenant_id=other"]]);
});

test("profile and favorite routes encode the business as a single path segment", () => {
  assert.equal(businessProfilePath("tenant/other"), "/businesses/tenant%2Fother/profile");
  assert.equal(favoritePath("tenant/other"), "/account/favorites/tenant%2Fother");
});
