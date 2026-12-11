import test from "node:test";
import assert from "node:assert/strict";
import {
  groupCanMove,groupMoveAttempt,groupMoveInput,groupMovePath,groupReplacementPath,
  matchesGroupPreview,readGroupMovePreview,replacementSlots,
} from "../lib/group-reschedule.ts";

const now=Date.parse("2026-12-08T13:00:00Z");
const day="2026-12-08";
const slot=(id,changes={})=>({
  id,service_id:"service-a",service:"Care & Grooming",tenant_id:"studio-a",timezone:"Asia/Kolkata",
  starts_at:"2026-12-08T14:00:00Z",available:true,published:true,allocation:"appointment",...changes,
});
const member=(id,original)=>({id,version:3,source:"self",status:"confirmed",slot:original});
const group={id:"receipt/a",items:[member("a",slot("old-a")),member("b",slot("old-b"))]};

test("replacement catalog is public, scoped by tenant/date, and encodes the optional service search literally",()=>{
  const url=new URL(groupReplacementPath(slot("old"),day),"https://winterfell.test");
  assert.equal(url.pathname,"/schedule/catalog");
  assert.equal(url.searchParams.get("tenant_id"),"studio-a");
  assert.equal(url.searchParams.get("day"),day);
  assert.equal(url.searchParams.get("service"),"Care & Grooming");
});

test("only distinct, upcoming, published appointments of the exact service and tenant on the requested day appear",()=>{
  const original=slot("old"),correct=slot("new");
  const rows=[correct,original,slot("different-service",{service_id:"service-b"}),slot("different-tenant",{tenant_id:"studio-b"}),
    slot("unavailable",{available:false}),slot("draft",{published:false}),slot("walk-in",{allocation:"walk_in"}),
    slot("different-day",{starts_at:"2026-12-08T20:00:00Z"}),slot("past",{starts_at:"2026-12-08T12:00:00Z"})];
  assert.deepEqual(replacementSlots(rows,original,day,now),[correct]);
  assert.deepEqual(replacementSlots(rows,slot("old",{service_id:undefined}),day,now),[]);
});

test("body preserves each booking ID/version, omits attendee overrides, and requires a replacement per member",()=>{
  assert.equal(groupCanMove(group,now),true);
  assert.equal(groupCanMove({...group,items:[group.items[0],{...group.items[1],status:"checked_in"}]},now),false);
  const a=slot("new-a"), b=slot("new-b");
  assert.equal(groupMoveInput(group,{a},false,now),null);
  assert.equal(groupMoveInput(group,{a,b:a},false,now),null);
  assert.equal(groupMoveInput(group,{a,b:slot("other",{service_id:"service-b"})},true,now),null);
  assert.deepEqual(groupMoveInput(group,{a,b},true,now),{items:[
    {booking_id:"a",expected_version:3,slot_id:"new-a"},
    {booking_id:"b",expected_version:3,slot_id:"new-b"},
  ],accept_risk:true});
});

test("review must match the exact candidate/member assignment and explicit risk flag",()=>{
  const a=slot("new-a"),b=slot("new-b"),body=groupMoveInput(group,{a,b},false,now);
  const members=[{booking_id:"a",slot_id:a.id},{booking_id:"b",slot_id:b.id}];
  assert.equal(matchesGroupPreview({slots:[b,a],members,requires_risk_acceptance:true},body),true);
  assert.equal(matchesGroupPreview({slots:[b,a],members},body),false);
  assert.equal(matchesGroupPreview({slots:[b,a],members:[
    {booking_id:"b",slot_id:a.id},{booking_id:"a",slot_id:b.id},
  ],requires_risk_acceptance:false},body),false);
});

test("review and commit paths are distinct; only changed commit payloads receive new keys",()=>{
  assert.equal(groupMovePath(group.id,true),"/schedule/booking-groups/receipt%2Fa/reschedule/preview");
  assert.equal(groupMovePath(group.id),"/schedule/booking-groups/receipt%2Fa/reschedule");
  const body=groupMoveInput(group,{a:slot("new-a"),b:slot("new-b")},true,now);
  const first=groupMoveAttempt(null,body,()=>"first");
  assert.equal(groupMoveAttempt(first,{...body},()=>assert.fail("retry must reuse key")),first);
  assert.equal(groupMoveAttempt(first,{...body,accept_risk:false},()=>"second").key,"second");
});

test("finish-by edits match an exact instant and removal stays distinct from keeping",()=>{
  const selected={a:slot("new-a"),b:slot("new-b")};
  const deadline="2026-12-08T16:00:00Z";
  const edited=groupMoveInput(group,selected,false,now,deadline);
  const cleared=groupMoveInput(group,selected,false,now,null);
  const members=[{booking_id:"a",slot_id:"new-a"},{booking_id:"b",slot_id:"new-b"}];
  const quote={slots:[selected.a,selected.b],members,requires_risk_acceptance:false};
  assert.equal(edited.deadline,deadline);
  assert.equal(cleared.deadline,null);
  assert.equal("deadline" in groupMoveInput(group,selected,false,now),false);
  assert.equal(matchesGroupPreview({...quote,deadline:"2026-12-08T21:30:00+05:30"},edited),true);
  assert.equal(matchesGroupPreview({...quote,deadline:null},edited),false);
  assert.equal(matchesGroupPreview({...quote,deadline},cleared),false);
  assert.equal(matchesGroupPreview({...quote,deadline:null},cleared),true);
});

test("a group review rejects changed times under the same slot ID and never relaxes disclosed risk",()=>{
  const make=id=>slot(id,{category:"salon",business:"Fixture studio",professional:"Fixture professional",
    professional_id:"pro",specialty:"Consultation",ends_at:"2026-12-08T14:30:00Z",estimated_start:"2026-12-08T14:00:00Z",
    estimated_finish:"2026-12-08T14:30:00Z",upper_finish:"2026-12-08T14:45:00Z",duration_min:30,buffer_min:15});
  const picked={a:make("new-a"),b:make("new-b")};
  const body=groupMoveInput(group,picked,false,now);
  const quote={slots:[picked.a,picked.b],members:[{booking_id:"a",slot_id:"new-a",deadline:null,risk:"none"},
    {booking_id:"b",slot_id:"new-b",deadline:null,risk:"none"}],requires_risk_acceptance:false,
    estimated_finish:"2026-12-08T14:30:00Z",upper_finish:"2026-12-08T14:45:00Z",deadline:null,risk:"none"};
  assert.equal(readGroupMovePreview(quote,body,picked),quote);
  assert.equal(readGroupMovePreview({...quote,slots:[{...picked.a,starts_at:"2026-12-08T14:15:00Z"},picked.b]},body,picked),null);
  assert.equal(readGroupMovePreview({...quote,slots:[{...picked.a,timezone:"Invalid/Timezone"},picked.b]},body,picked),null);
  assert.equal(readGroupMovePreview({...quote,risk:"tight"},body,picked),null);
  assert.equal(readGroupMovePreview({...quote,members:[quote.members[0],null]},body,picked),null);
});
