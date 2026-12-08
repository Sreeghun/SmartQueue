import test from "node:test";
import assert from "node:assert/strict";
import { branchNameForRef, branchesPath, branchPath, isBusinessId, listedProfessionals, professionalAppointments, professionalPath, profilePaths, publishedAppointments } from "../app/business/[businessId]/profile-data.ts";

const id="00000000-0000-4000-8000-000000000001";
const now=Date.parse("2026-12-08T09:00:00Z");
const base={tenant_id:id,allocation:"appointment",available:true};
const at=hour=>`2026-12-08T${hour}:00:00Z`;

test("business profile accepts one UUID only and scopes available appointment lookup",()=>{
  assert.equal(isBusinessId(id),true);
  for(const bad of ["",`${id}/profile`,`${id}?tenant_id=other`,` ${id}`,`${id}\nextra`])
    assert.throws(()=>profilePaths(bad),/Invalid business reference/);
  assert.deepEqual(profilePaths(id),{
    profile:`/businesses/${id}/profile`,appointments:`/schedule/catalog?tenant_id=${id}&limit=20`,
  });
});

test("profile only shows future available appointments for requested business",()=>{
  const rows=[
    {...base,id:"b",starts_at:at(11)},
    {...base,id:"old",starts_at:at("08")},
    {...base,id:"invalid",starts_at:"not a date"},
    {...base,id:"walk",allocation:"walk_in",starts_at:at(10)},
    {...base,id:"not-available",available:false,starts_at:at(10)},
    {...base,id:"another",tenant_id:"other",starts_at:at(10)},
    {...base,id:"a",starts_at:at(10)},
    {...base,id:"a",starts_at:at(10)},
  ];
  assert.deepEqual(publishedAppointments(rows,id,now).map(slot=>slot.id),["a","b"]);
});

test("professional route is tenant bound and only shows active published data",()=>{
  const person="00000000-0000-4000-8000-000000000002";
  const row={...base,id:"professional-slot",published:true,professional:"Visible name",professional_id:person,starts_at:at(10)};
  const rows=[row,{...row,id:"not-published",published:false},{...row,id:"elsewhere",tenant_id:"other"}];
  assert.deepEqual(listedProfessionals(rows,id,now),[{id:person,name:"Visible name"}]);
  assert.deepEqual(professionalAppointments(rows,id,person,now).map(slot=>slot.id),["professional-slot"]);
  assert.equal(professionalPath(id,person),`/business/${id}/professionals/${person}`);
});

test("public branch URL safely round-trips one visible Unicode label",()=>{
  const name="Centre & North / వైద్య";
  const reference=branchPath(id,name).split("/").at(-1);
  assert.equal(branchNameForRef(reference),name);
  assert.equal(branchNameForRef("c080"),null);
  assert.equal(branchNameForRef("0a"),null);
  assert.equal(branchNameForRef("ab".repeat(481)),null);
  const lookup=new URL(branchesPath(id,name),"https://public.test");
  assert.equal(lookup.searchParams.get("name"),name);
});
