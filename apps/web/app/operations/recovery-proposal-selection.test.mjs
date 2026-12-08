import test from "node:test";
import assert from "node:assert/strict";
import {makeRecoverySelection,currentRecoveryBooking,replacementMatchesRecovery} from "./recovery-proposal-selection.ts";
const now=Date.parse("2026-12-08T18:00:00Z");
const tenant={id:"tenant-a",role:"receptionist",timezone:"Asia/Kolkata",status:"active"};
const session={session_id:"staff-session",can_use_operations:true,expires_at:"2026-12-09T00:00:00Z"};
const booking={id:"booking",version:3,status:"confirmed",source:"self",slot:{id:"original",tenant_id:tenant.id,
  timezone:tenant.timezone,allocation:"appointment",starts_at:"2026-12-09T02:00:00Z",service_id:"cut",service:"Cut"}};
const suggestion={slot_id:"next",starts_at:"2026-12-08T19:00:00Z"};
const selection=makeRecoverySelection(booking,tenant.id,session.session_id,tenant.timezone,suggestion,now,now);
const replacement={...booking.slot,id:suggestion.slot_id,starts_at:suggestion.starts_at,published:true,available:true};
const view={tenant,session,bookings:[booking]};

test("recovery uses business-local day and scoped, short-lived IDs",()=>{
  assert.equal(selection.day,"2026-12-09");
  assert.equal(selection.expiresAt,now+60_000);
  assert.equal(currentRecoveryBooking(selection,view,now),booking);
  assert.equal(currentRecoveryBooking(selection,view,now+60_000),null);
  assert.equal(makeRecoverySelection(booking,tenant.id,session.session_id,"UTC",suggestion,now,now),null);
  assert.equal(makeRecoverySelection(booking,tenant.id,session.session_id,tenant.timezone,{...suggestion,slot_id:"original"},now,now),null);
});

test("wrong role, tenant, session, booking version or state invalidate the shortcut",()=>{
  for(const changed of [
    {...view,tenant:{...tenant,role:"customer"}},{...view,tenant:{...tenant,id:"tenant-b"}},
    {...view,tenant:{...tenant,status:"suspended"}},{...view,session:{...session,session_id:"other"}},
    {...view,session:{...session,can_use_operations:false}},{...view,session:{...session,expires_at:new Date(now).toISOString()}},
    {...view,bookings:[{...booking,version:4}]},{...view,bookings:[{...booking,status:"cancelled"}]},
    {...view,bookings:[{...booking,source:"reception"}]},{...view,bookings:[booking,booking]},
  ])assert.equal(currentRecoveryBooking(selection,changed,now),null);
  assert.equal(currentRecoveryBooking({...selection,day:"2026-12-08"},view,now),null);
});

test("fresh replacement must be same service, tenant, day and instant, explicitly available",()=>{
  assert.equal(replacementMatchesRecovery(replacement,selection,booking,now),true);
  for(const change of [{id:"other"},{tenant_id:"tenant-b"},{service_id:"other"},{available:false},
    {published:false},{allocation:"walk_in"},{starts_at:"2026-12-08T20:00:00Z"},{timezone:"UTC"}])
    assert.equal(replacementMatchesRecovery({...replacement,...change},selection,booking,now),false);
  assert.equal(replacementMatchesRecovery(replacement,selection,booking,now+60_000),false);
  assert.equal(replacementMatchesRecovery(replacement,selection,{...booking,version:4},now),false);
});
