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

test('only the reviewed replacement, deadline and attendee can confirm a mobile move',async()=>{
  const {readMobileRescheduleReceipt}=await import('../lib/reschedule.ts');
  const deadline='2027-01-02T13:45:00Z';
  const dependent={id:'sample-relative',name:'Sample relative'};
  const target={id:'moved-slot',tenant_id:'sample-tenant',service_id:'sample-service',business:'Sample business',
    professional:'Sample professional',service:'Sample service',allocation:'appointment',timezone:'UTC',starts_at:'2027-01-02T13:00:00Z'};
  const original={...booking,id:'original-visit',token_number:15,dependent,deadline};
  const moved={...original,id:'new-visit',token_number:16,version:1,slot:target};
  assert.equal(readMobileRescheduleReceipt(moved,original,target,undefined),moved);
  assert.throws(()=>readMobileRescheduleReceipt({...moved,id:original.id},original,target,undefined));
  assert.throws(()=>readMobileRescheduleReceipt({...moved,token_number:original.token_number},original,target,undefined));
  assert.throws(()=>readMobileRescheduleReceipt({...moved,slot:{...target,id:'wrong-slot'}},original,target,undefined));
  assert.throws(()=>readMobileRescheduleReceipt({...moved,dependent:null},original,target,undefined));
  assert.throws(()=>readMobileRescheduleReceipt({...moved,deadline:null},original,target,undefined));
  assert.equal(readMobileRescheduleReceipt({...moved,deadline:null},original,target,null).deadline,null);
});
