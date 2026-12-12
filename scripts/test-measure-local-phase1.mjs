import assert from "node:assert/strict";
import test from "node:test";
import {checkCatalogWarmup, classifyResults} from "./measure-local-phase1.mjs";

function booking(body, status = 201) {
  return {kind: "bookings", status, expected: 201, tenant: "expected-tenant", slotId: "expected-slot", body, ms: 60};
}

function receipt(overrides) {
  return {status: "confirmed", token_number: 1, slot: {id: "expected-slot", tenant_id: "expected-tenant"}, ...overrides};
}

test("counts only successful bookings with a matching confirmed receipt", () => {
  const valid = booking(receipt());
  const invalid = [
    booking(null),
    booking(receipt({status: "cancelled"})),
    booking(receipt({slot: {id: "wrong-slot", tenant_id: "expected-tenant"}})),
    booking(receipt({slot: {id: "expected-slot", tenant_id: "wrong-tenant"}})),
    booking(receipt({token_number: "1"})),
    booking(receipt({token_number: 0})),
  ];
  const results = classifyResults([valid, ...invalid]);
  assert.deepEqual(results.bookings, [valid]);
  assert.deepEqual(results.invalidReceipts, invalid);
  assert.deepEqual(results.unexpected, invalid);
});

test("transport and HTTP failures stay distinct from invalid successful receipts", () => {
  const timeout = booking(null, 0);
  const rejected = booking(null, 503);
  const read = {kind: "reads", route: "catalog", status: 200, expected: 200, body: []};
  assert.deepEqual(classifyResults([timeout, rejected, read]), {
    bookings: [], invalidReceipts: [], invalidReads: [], unexpected: [timeout, rejected],
  });
});

test("only a complete isolated catalog warm-up can enter timed measurement", () => {
  const a = {tenant_id: "tenant-a", id: "slot-a"};
  const b = {tenant_id: "tenant-b", id: "slot-b"};
  const tenants = [a, b].map(row => ({tenant: row.tenant_id, slots: [{id: row.id}]}));
  assert.doesNotThrow(() => checkCatalogWarmup({status: 200, body: [b, a]}, tenants));
  for (const body of [null, [a], [a, a], [a, null], [a, b, a], [a, {...b, id: "wrong-slot"}]]) {
    assert.throws(() => checkCatalogWarmup({status: 200, body}, tenants),
      /^Error: Catalog warm-up did not match the disposable fixtures; timed workload not started\.$/);
  }
  for (const status of [0, 503]) {
    assert.throws(() => checkCatalogWarmup({status, body: [a, b]}, tenants),
      /Catalog warm-up failed .*; timed workload not started\./);
  }
});

test("counts malformed or mismatched timed reads as unexpected despite HTTP 200", () => {
  const catalog = body => ({kind: "reads", route: "catalog", status: 200,
    expected: 200, tenant: "tenant-a", body});
  const queue = body => ({...catalog(body), route: "staff_queue"});
  const slot = {id: "slot-a", tenant_id: "tenant-a"};
  const malformed = [catalog(null), catalog({}), catalog([null]), queue([{id: "booking"}]),
    catalog([{...slot, tenant_id: "tenant-b"}]),
    queue([{id: "booking", slot: {...slot, tenant_id: "tenant-b"}}])];
  const results = classifyResults([
    catalog([]), catalog([slot]), queue([]), queue([{id: "booking", slot}]), ...malformed,
  ]);
  assert.deepEqual(results.invalidReads, malformed);
  assert.deepEqual(results.unexpected, malformed);
  assert.deepEqual(results.invalidReceipts, []);
});
