import assert from "node:assert/strict";
import {test} from "node:test";
import {professionalSummaryTtl,publicProfessionalSummaries} from "../lib/public-professionals.ts";

const tenant="business-one";
const time=Date.parse("2026-11-01T05:00:00Z"), day="2026-11-01", timezone="America/New_York";
const id="11111111-2222-4333-8444-555555555555";
const second="22222222-2222-4333-8444-555555555555";
const slot={tenant_id:tenant,timezone,allocation:"appointment",published:true,available:true,
  professional_id:id,professional:"Sample Professional",specialty:"Family care",
  service:"Consultation",branch_name:"East branch",starts_at:"2026-11-01T01:30:00-04:00"};
const derive=(rows,receipt=time,now=time)=>publicProfessionalSummaries(rows,tenant,day,timezone,receipt,now);

test("shows each professional once with deduped public descriptions and the next time",()=>{
  const result=derive([{...slot,service:"Follow-up",branch_name:"North branch",starts_at:"2026-11-01T06:45:00Z"},
    slot,slot,{...slot,professional_id:second,professional:"Another Professional",starts_at:"2026-11-01T07:00:00Z"}]);
  assert.deepEqual(result.map(item=>item.id),[id,second]);
  assert.deepEqual(result[0].services,["Consultation","Follow-up"]);
  assert.deepEqual(result[0].locations,["East branch","North branch"]);
  assert.equal(result[0].next.startsAt,slot.starts_at);
});

test("requires fresh verified scope and valid future published appointment data",()=>{
  assert.deepEqual(derive([slot],time-professionalSummaryTtl),[]);
  assert.deepEqual(derive([slot],time+1),[]);
  assert.deepEqual(derive([slot],0),[]);
  for(const patch of [{tenant_id:"other"},{timezone:"UTC"},{starts_at:"2026-10-31T23:30:00-04:00"},
    {starts_at:"2026-11-02T01:30:00-05:00"},{starts_at:"2026-11-01T01:30:00"},
    {starts_at:"2026-02-30T01:30:00-05:00"},{starts_at:"2026-11-01T01:30:00-05:70"},
    {professional_id:"name"},{professional:"Name\u202e"},{published:false},{available:false},{allocation:"walk_in"},
    {specialty:" "},{branch_name:" Invalid "}]){
    assert.deepEqual(derive([{...slot,...patch}]),[],JSON.stringify(patch));
  }
  assert.deepEqual(publicProfessionalSummaries([slot],tenant,day,"Bad/Zone",time,time),[]);
  assert.deepEqual(derive(Array.from({length:101},()=>slot)),[]);
});

test("the business-local day and changing DST offset determine the next label",()=>{
  const later={...slot,starts_at:"2026-11-01T01:30:00-05:00"};
  assert.match(derive([later,slot])[0].next.label,/GMT-4/);
  const afterFirst=Date.parse(slot.starts_at)+1;
  assert.match(derive([later,slot],afterFirst,afterFirst)[0].next.label,/GMT-5/);
  const indiaTime=Date.parse("2026-11-01T18:00:00Z");
  const indiaSlot={...slot,timezone:"Asia/Kolkata",starts_at:"2026-11-01T19:00:00Z"};
  assert.equal(publicProfessionalSummaries([indiaSlot],tenant,"2026-11-02","Asia/Kolkata",indiaTime,indiaTime).length,1);
  assert.deepEqual(publicProfessionalSummaries([indiaSlot],tenant,"2026-11-01","Asia/Kolkata",indiaTime,indiaTime),[]);
});

test("inconsistent identities do not appear while other professionals stay visible",()=>{
  assert.deepEqual(derive([slot,{...slot,specialty:"Different specialty"},slot,
    {...slot,professional_id:second,branch_name:null}]).map(item=>[item.id,item.locations]),[[second,[]]]);
});
