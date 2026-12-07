import {test} from "node:test";
import assert from "node:assert/strict";
import {deadlineRisk,proposalDecision,proposalPending} from "../lib/reschedule-proposals.ts";

test("proposal acceptance explicitly carries consent and decline cannot accept",()=>{
  assert.deepEqual(proposalDecision("one/two","accept",true),{path:"/schedule/reschedule-proposals/one%2Ftwo/accept",body:{accept_risk:true}});
  assert.deepEqual(proposalDecision("test","decline",true),{path:"/schedule/reschedule-proposals/test/decline",body:{}});
});

test("proposal interactivity respects expiration and original booking deadline",()=>{
  const proposal={booking_id:"original",status:"pending",expires_at:"2027-01-01T09:00:00Z",replacement:{upper_finish:"2027-01-01T11:00:00Z"}};
  assert.equal(proposalPending(proposal,Date.parse("2027-01-01T08:00:00Z")),true);
  assert.equal(proposalPending(proposal,Date.parse(proposal.expires_at)),false);
  assert.equal(proposalPending({...proposal,status:"superseded"},0),false);
  assert.equal(deadlineRisk(proposal,[{id:"original",deadline:"2027-01-01T10:59:00Z"}]),true);
  assert.equal(deadlineRisk(proposal,[{id:"other",deadline:"2027-01-01T10:59:00Z"}]),false);
  assert.equal(deadlineRisk(proposal,[{id:"original",deadline:"2027-01-01T11:00:00Z"}]),false);
});
