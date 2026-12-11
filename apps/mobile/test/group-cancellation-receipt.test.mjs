import test from "node:test";
import assert from "node:assert/strict";
import {matchesGroupCancellationReceipt} from "../lib/group-cancellation-receipt.ts";

const intent={members:[{booking_id:"a",expected_version:3},{booking_id:"b",expected_version:5}]};
const items=[{id:"b",version:6,status:"cancelled"},{id:"a",version:4,status:"cancelled"}];
const receipt={id:"expected",items};

test("group cancellation success binds every cancelled member and next version to the exact group",()=>{
  assert.equal(matchesGroupCancellationReceipt(receipt,"expected",intent),true);
  for(const invalid of [null,{}, {...receipt,id:"other"},{...receipt,items:[items[0]]},
    {...receipt,items:[items[0],items[0]]},{...receipt,items:[items[0],{...items[1],status:"confirmed"}]},
    {...receipt,items:[items[0],{...items[1],version:3}]},{...receipt,items:[items[0],{...items[1],id:"outside"}]}]){
    assert.equal(matchesGroupCancellationReceipt(invalid,"expected",intent),false);
  }
});
