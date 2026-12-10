import {test} from "node:test";
import assert from "node:assert/strict";
import {readBookingHistory} from "../lib/history-response.ts";

const starts="2026-12-12T10:00:00Z";
const row={id:"booking",token_number:1,version:1,status:"confirmed",source:"self",risk:"none",deadline:null,
  slot:{id:"slot",tenant_id:"tenant",service_id:"service",business:"Example studio",service:"Trim",
    professional:"Example staff",timezone:"UTC",starts_at:starts},dependent:{id:"dependent",name:"Sample attendee"}};

test("only a verified array can be empty and nested invalid data never reaches private action cards",()=>{
  assert.deepEqual(readBookingHistory([]),[]);
  assert.deepEqual(readBookingHistory([row]),[row]);
  for(const payload of [null,{items:[]},[null],[row,row],[{...row,version:0}],
    [{...row,status:"unexpected"}],[{...row,dependent:{name:{}}}],[{...row,slot:{...row.slot,timezone:"Invalid/Zone"}}]])
    assert.equal(readBookingHistory(payload),null);
});
