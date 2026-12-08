import test from "node:test";
import assert from "node:assert/strict";
import {parseProfileBookingContext,contextualAppointments,profileBookingHref,tenantDay} from "./profile-booking-context.ts";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const foreign="31883db4-e390-4d0c-9b74-20bee9a960fe";
const now=Date.parse("2026-12-08T18:00:00Z");
const row={id:"first",tenant_id:business,professional_id:professional,branch_name:"Central & East",
  timezone:"Asia/Kolkata",starts_at:"2026-12-08T19:00:00Z",allocation:"appointment",available:true,published:true};
const context={business,professional,branch:row.branch_name,day:"2026-12-09"};
const query=new URLSearchParams(context).toString();

test("strict query contract and exact decoded branch label",()=>{
  assert.deepEqual(parseProfileBookingContext(""),{kind:"none"});
  assert.deepEqual(parseProfileBookingContext("?"+query),{kind:"context",context});
  for(const malformed of [query+"&business="+business,query+"&day=2026-12-09",query+"&slot=first",
    "business="+business,"day=2026-12-09","business=not-uuid&day=2026-12-09",
    "business="+business+"&day=2026-02-30",query.replace(professional,"bad"),
    query.replace("Central+%26+East","%FF"),query.replace("Central+%26+East","%20East"),query+"&branch="]){
    assert.equal(parseProfileBookingContext(malformed).kind,"invalid",malformed);
  }
});

test("all filters match one fresh explicitly published future tenant row",()=>{
  const rows=[row,{...row,id:"foreign",tenant_id:foreign},
    {...row,id:"unpublished",published:false},{...row,id:"missing-publication",published:undefined},
    {...row,id:"taken",available:false},{...row,id:"walk",allocation:"walk_in"},
    {...row,id:"past",starts_at:"2026-12-08T17:00:00Z"},
    {...row,id:"wrong-professional",professional_id:foreign},
    {...row,id:"wrong-branch",branch_name:"central & East"},
    {...row,id:"wrong-day",starts_at:"2026-12-09T20:00:00Z"}];
  assert.deepEqual(contextualAppointments(rows,context,now),[row]);
  assert.deepEqual(contextualAppointments(rows.filter(r=>r!==row),context,now),[]);
  assert.deepEqual(contextualAppointments([row,row],context,now),[]);
  assert.deepEqual(contextualAppointments([row],context,Date.parse(row.starts_at)),[]);
});

test("link uses tenant day, not branch display day, and expires with snapshot",()=>{
  assert.equal(tenantDay(Date.parse(row.starts_at),"America/Los_Angeles"),"2026-12-08");
  assert.equal(tenantDay(Date.parse(row.starts_at),row.timezone),"2026-12-09");
  const href=profileBookingHref([row],business,row.timezone,now,{professional,branch:row.branch_name},now);
  assert.deepEqual(parseProfileBookingContext(new URL(href,"https://example.invalid").search),{kind:"context",context});
  assert.equal(profileBookingHref([row],business,row.timezone,now,{},now+60_000),"/book#discover");
  assert.equal(profileBookingHref([{...row,published:false}],business,row.timezone,now,{},now),"/book#discover");
  assert.equal(profileBookingHref([{...row,starts_at:"2099-01-01T00:00:00Z"}],business,row.timezone,now,{},now),"/book#discover");
});
