import {test} from "node:test";
import assert from "node:assert/strict";
import {readDeclinedOffer,readOfferAcceptanceReceipt,readOfferList} from "../lib/offer-display.ts";

const offer={id:"offer",slot_id:"slot",service_id:"service",business:"Sample Studio",service:"Haircut",
  branch_name:null,starts_at:"2026-12-12T08:00:00Z",expires_at:"2026-12-10T08:00:00.123456Z",
  timezone:"Asia/Kolkata",status:"offered",version:1};

test("reads empty and valid UTC and offset offers",()=>{
  assert.deepEqual(readOfferList({items:[]}),[]);
  const rows=[offer,{...offer,id:"other",starts_at:"2026-12-12T13:30:00+05:30",status:"accepted"}];
  assert.deepEqual(readOfferList({items:rows}),rows);
});

test("does not display partial, duplicated, or ambiguous offer snapshots",()=>{
  for(const value of [null,{}, {items:[null]}, {items:[offer,offer]},
    ...[{version:0},{status:"unknown"},{timezone:"Invalid/Zone"},{expires_at:"2026-12-10T08:00:00"},
      {starts_at:"not-a-date"},{branch_name:3}].map(fields=>({items:[offer,{...offer,id:"other",...fields}]}))]){
    assert.throws(()=>readOfferList(value),/Offer list is unavailable/);
  }
});

test("decline receipts must identify only the original offer and its exact next version",()=>{
  const accepted={...offer,status:"declined",version:2};
  assert.equal(readDeclinedOffer(accepted,offer),accepted);
  for(const fields of [{id:"other"},{slot_id:"other-slot"},{service_id:"other-service"},{version:1},{version:3},
    {status:"accepted"},{timezone:"Invalid/Zone"}]){
    assert.throws(()=>readDeclinedOffer({...accepted,...fields},offer),/Decline receipt is unavailable/);
  }
});

test("an accepted offer must return a confirmed booking of the exact offered service and time",()=>{
  const booking={id:"private-booking",status:"confirmed",source:"self",version:1,token_number:1,
    slot:{id:offer.slot_id,tenant_id:"sample-tenant",business:offer.business,service:offer.service,service_id:offer.service_id,
      starts_at:"2026-12-12T13:30:00+05:30",timezone:offer.timezone,professional:"Sample stylist",allocation:"appointment"}};
  assert.equal(readOfferAcceptanceReceipt(booking,offer),booking);
  for(const changed of [{...booking,status:"cancelled"},{...booking,token_number:null},{...booking,dependent:{name:"Other person"}},
    {...booking,slot:{...booking.slot,id:"other"}},{...booking,slot:{...booking.slot,starts_at:"2026-12-12T08:01:00Z"}},
    {...booking,slot:{...booking.slot,service_id:"other-service"}},null]){
    assert.throws(()=>readOfferAcceptanceReceipt(changed,offer),/Acceptance receipt is unavailable/);
  }
});
