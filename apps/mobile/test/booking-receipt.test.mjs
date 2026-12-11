import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readSingleBookingReceipt} from '../lib/booking-receipt.ts';

const slot={id:"slot-a",tenant_id:"business-a",service_id:"service-a",business:"A",service:"Visit",
  professional:"Staff",starts_at:"2030-02-06T08:00:00Z",timezone:"UTC",allocation:"appointment"};
const receipt={id:"booking-a",token_number:3,version:1,source:"self",status:"confirmed",deadline:null,slot};

test('single booking receipt confirms only the exact appointment with a valid token',()=>{
  assert.equal(readSingleBookingReceipt(receipt,slot,null),receipt);
  for(const change of [{source:"reception"},{status:"cancelled"},{token_number:0},{slot:{...slot,id:"other"}},
    {slot:{...slot,tenant_id:"other"}},{slot:{...slot,service_id:"other"}},
    {slot:{...slot,starts_at:"2030-02-06T09:00:00Z"}},{deadline:"2030-02-06T10:00:00Z"},
    {dependent:{id:"unexpected",name:"Synthetic dependent"}}]){
    assert.throws(()=>readSingleBookingReceipt({...receipt,...change},slot,null),/could not be verified/);
  }
});

test('dependent booking requires receipt for the reviewed profile and deadline',()=>{
  const deadline="2030-02-06T10:00:00.000Z";
  const dependent={id:"profile-a",name:"Synthetic dependent"};
  const booked={...receipt,dependent,deadline:"2030-02-06T10:00:00Z"};
  assert.equal(readSingleBookingReceipt(booked,slot,deadline,dependent.id),booked);
  assert.throws(()=>readSingleBookingReceipt(booked,slot,deadline,"profile-b"),/could not be verified/);
  assert.throws(()=>readSingleBookingReceipt(receipt,slot,deadline,dependent.id),/could not be verified/);
});
