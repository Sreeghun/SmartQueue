import assert from "node:assert/strict";
import {test} from "node:test";
import {calendarMoveHint,moveSource} from "./calendar-move-model.ts";

const now=Date.parse("2030-03-04T10:00:00Z");
const scope={tenant:{id:"studio",role:"receptionist",timezone:"Asia/Kolkata",status:"active"},
  session:{session_id:"staff-session",can_use_operations:true,expires_at:"2030-03-04T12:00:00Z"}};
const source={id:"booking",version:3};
const booking={...source,status:"confirmed",source:"self",slot:{id:"old",tenant_id:"studio",
  timezone:"Asia/Kolkata",allocation:"appointment",starts_at:"2030-03-04T11:00:00Z",service_id:"consult",service:"Consult"}};
const replacement={...booking.slot,id:"new",starts_at:"2030-03-04T20:00:00Z",available:true,published:true};

test("calendar moves are version-bound hints scoped to the business-local loaded day",()=>{
  const result=calendarMoveHint(source,scope,[booking],replacement,"2030-03-05",now);
  assert.ok(result);
  assert.equal(result.bookingVersion,3);
  assert.equal(result.day,"2030-03-05");
  assert.equal(result.expiresAt,now+60_000);
  assert.equal(result.sessionRef,"staff-session");
  assert.equal(calendarMoveHint(source,scope,[booking],replacement,"2030-03-04",now),null);
  assert.equal(moveSource({...source,version:2},scope,[booking],now),null);
  assert.equal(moveSource(source,scope,[booking,{...booking,version:4}],now),null);
});

test("calendar refuses foreign, conflicting, private and walk-in targets and ineligible sources",()=>{
  for(const target of [{id:"old"},{tenant_id:"other"},{timezone:"UTC"},{available:false},{published:false},
    {allocation:"walk_in"},{allocation:"recovery"},{service_id:"other"},{starts_at:"invalid"}]){
    assert.equal(calendarMoveHint(source,scope,[booking],{...replacement,...target},"2030-03-05",now),null);
  }
  for(const altered of [{status:"checked_in"},{source:"walk_in"},{status:"cancelled"}]){
    assert.equal(moveSource(source,scope,[{...booking,...altered}],now),null);
  }
  assert.equal(moveSource(source,{...scope,tenant:{...scope.tenant,role:"counter_staff"}},[booking],now),null);
  assert.equal(moveSource(source,{...scope,session:{...scope.session,expires_at:"2030-03-04T09:59:00Z"}},[booking],now),null);
});
