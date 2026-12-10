import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveBookingDeadline,deadlineFieldValue} from './business-local-deadline.ts';

test('customer deadlines round trip in the business timezone, including local midnight',()=>{
  const instant=Date.parse('2026-12-10T19:00:00Z');
  assert.equal(deadlineFieldValue(instant,'Asia/Kolkata'),'2026-12-11T00:30');
  assert.equal(resolveBookingDeadline('2026-12-11T00:30','Asia/Kolkata'),instant);
  assert.equal(resolveBookingDeadline('2026-12-11T00:30','UTC'),Date.parse('2026-12-11T00:30:00Z'));
});
test('skipped, repeated or invalid wall clock times are never converted silently',()=>{
  for(const value of ['2026-11-01T01:30','2026-03-08T02:30','2026-02-30T14:20','2026-11-01T01:30Z'])
    assert.equal(resolveBookingDeadline(value,'America/New_York'),null);
  assert.equal(deadlineFieldValue(0,'Invalid/Zone'),'');
});
