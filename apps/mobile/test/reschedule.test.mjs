import assert from 'node:assert/strict';
import test from 'node:test';
import {canReschedule,mobileRescheduleRequest} from '../lib/reschedule.ts';

const start='2027-01-02T12:00:00Z';
const booking={id:'opaque / id',status:'confirmed',source:'self',version:3,slot:{allocation:'appointment',starts_at:start}};
test('only upcoming confirmed self-booked appointments can be changed',()=>{
  const before=Date.parse(start)-1;
  assert.equal(canReschedule(booking,before),true);
  assert.equal(canReschedule(booking,Date.parse(start)),false);
  assert.equal(canReschedule({...booking,source:'reception'},before),false);
  assert.equal(canReschedule({...booking,status:'checked_in'},before),false);
  assert.equal(canReschedule({...booking,slot:{...booking.slot,allocation:'walk_in'}},before),false);
});
test('rescheduling is version-scoped and keeps a deadline unless explicitly cleared',()=>{
  const request=mobileRescheduleRequest(booking,'new-slot',undefined,true);
  assert.equal(request.path,'/schedule/bookings/opaque%20%2F%20id/reschedule');
  assert.deepEqual(request.body,{slot_id:'new-slot',expected_version:3,accept_risk:true});
  assert.deepEqual(mobileRescheduleRequest(booking,'new-slot',null,false).body,
    {slot_id:'new-slot',expected_version:3,accept_risk:false,deadline:null});
});

test('rescheduling sends the chosen instant and never derives one from the device timezone',()=>{
  const deadline='2027-01-02T12:45:00.000Z';
  assert.deepEqual(mobileRescheduleRequest(booking,'new-slot',deadline,true).body,
    {slot_id:'new-slot',expected_version:3,deadline,accept_risk:true});
});
