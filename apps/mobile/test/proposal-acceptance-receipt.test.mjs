import {test} from "node:test";
import {equal,throws} from "node:assert/strict";
import {readProposalAcceptanceReceipt} from "../lib/reschedule-proposals.ts";

const slot={id:"replacement",tenant_id:"one",timezone:"Asia/Kolkata",allocation:"appointment",
  starts_at:"2026-12-12T09:00:00Z",business:"Synthetic",service:"Visit",professional:"Sample"};
const proposal={booking_id:"original",replacement:slot};
const receipt={id:"new",version:1,status:"confirmed",source:"self",token_number:25,slot};
test("proposal receipt verifies the new booking and exact accepted tenant, slot and instant",()=>{
  equal(readProposalAcceptanceReceipt(receipt,proposal),receipt);
  for(const invalid of [null,{...receipt,id:"original"},{...receipt,token_number:null},{...receipt,status:"cancelled"},
    {...receipt,source:"reception"},{...receipt,slot:{...slot,allocation:"walk_in"}},
    {...receipt,slot:{...slot,id:"wrong"}},{...receipt,slot:{...slot,tenant_id:"two"}},
    {...receipt,slot:{...slot,timezone:"UTC"}},{...receipt,slot:{...slot,starts_at:"2026-12-12T09:10:00Z"}}]){
    throws(()=>readProposalAcceptanceReceipt(invalid,proposal),/Unverified/);
  }
});
