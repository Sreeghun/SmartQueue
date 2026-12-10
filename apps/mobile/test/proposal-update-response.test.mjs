import assert from "node:assert/strict";
import {test} from "node:test";
import {readProposalExpiry} from "../lib/reschedule-proposals.ts";

const now=Date.parse("2026-12-10T10:00:00Z");
const row={id:"synthetic-proposal",booking_id:"appointment",status:"pending",expires_at:"2026-12-10T11:00:00Z"};
test("proposal availability distinguishes verified empty from malformed or ambiguous success",()=>{
  assert.equal(readProposalExpiry([],now),null);
  assert.equal(readProposalExpiry([{...row,status:"accepted"}],now),null);
  assert.equal(readProposalExpiry([row],now),Date.parse(row.expires_at));
  assert.equal(readProposalExpiry([row],Date.parse(row.expires_at)),null);
  for(const payload of [{items:[]},[row,null],[row,row],[{...row,expires_at:"2027-02-30T12:00:00Z"}]])
    assert.equal(readProposalExpiry(payload,now),undefined);
});
