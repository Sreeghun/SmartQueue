import {test} from "node:test";
import assert from "node:assert/strict";
import {archiveDependent, appointmentInput, appointmentRiskReview, createDependent, listDependents, readDependentProfiles} from "../lib/dependents-api.ts";

test("booking payload defaults to self and includes a dependent only when selected",()=>{
  const self={slot_id:"slot",deadline:null,accept_risk:false};
  assert.deepEqual(appointmentInput("slot","",false),self);
  assert.deepEqual(appointmentInput("slot","",false,""),self);
  assert.deepEqual(appointmentInput("slot","2026-12-08T14:00:00+05:30",true,"person"),
    {slot_id:"slot",deadline:"2026-12-08T08:30:00.000Z",accept_risk:true,dependent_id:"person"});
});

test("private mobile profile calls use bearer auth, explicit consent, and handle empty archive response",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push([url,options]);
    if(options.method==="DELETE")return new Response(null,{status:204});
    return Response.json(options.method==="GET"?{items:[{id:"id",name:"Dependent"}]}:{id:"id",name:"Dependent"});
  });
  const base="http://example.invalid/";
  const signal=new AbortController().signal;
  assert.deepEqual(await listDependents(base,"account-token",signal),[{id:"id",name:"Dependent"}]);
  assert.deepEqual(await createDependent(base,"account-token","  Dependent  ",signal),{id:"id",name:"Dependent"});
  await archiveDependent(base,"account-token","id/slash",signal);
  assert.deepEqual(calls.map(([url,o])=>[url,o.method,o.headers.Authorization,o.signal===signal]),[
    ["http://example.invalid/api/v1/account/dependents","GET","Bearer account-token",true],
    ["http://example.invalid/api/v1/account/dependents","POST","Bearer account-token",true],
    ["http://example.invalid/api/v1/account/dependents/id%2Fslash","DELETE","Bearer account-token",true],
  ]);
  assert.deepEqual(JSON.parse(calls[1][1].body),{name:"Dependent",confirm_authority:true});
});

test("archive failure remains a failure and preserves API error code",async t=>{
  t.mock.method(globalThis,"fetch",async ()=>Response.json({code:"RESOURCE_NOT_FOUND",message:"Resource unavailable."},{status:404}));
  await assert.rejects(archiveDependent("http://example.invalid","account-token","missing"),{status:404,code:"RESOURCE_NOT_FOUND"});
});

test("deadline risk review is specific to the attendee, deadline and displayed estimate",()=>{
  const original={id:"slot",available:true,starts_at:"2026-12-08T08:00:00Z",estimated_start:"2026-12-08T08:00:00Z",
    estimated_finish:"2026-12-08T08:30:00Z",upper_finish:"2026-12-08T08:40:00Z"};
  const deadline="2026-12-08T14:05:00+05:30";
  const review=appointmentRiskReview(original,deadline,"customer");
  assert.ok(review);
  assert.equal(appointmentRiskReview({...original},deadline,"customer"),review);
  assert.notEqual(appointmentRiskReview({...original,upper_finish:"2026-12-08T08:45:00Z"},deadline,"customer"),review);
  assert.notEqual(appointmentRiskReview(original,deadline,"customer","dependent"),review);
  assert.notEqual(appointmentRiskReview(original,deadline,"other-customer"),review);
  assert.notEqual(appointmentRiskReview(original,"2026-12-08T14:06:00+05:30","customer"),review);
  assert.equal(appointmentRiskReview(original,"2026-12-08T14:15:00+05:30","customer"),null);
  assert.equal(appointmentRiskReview({...original,available:false},deadline,"customer"),null);
});

test("dependent profiles only authorize complete bounded readable snapshots",()=>{
  const valid={id:"sample-one",name:"సింథటిక్"};
  assert.deepEqual(readDependentProfiles({items:[]}),[]);
  assert.deepEqual(readDependentProfiles({items:[{...valid,private_note:"ignored"}]}),[valid]);
  for(const payload of [null,[],{}, {items:[null]}, {items:[valid,valid]},
    {items:[{id:"different",name:{}}]}, {items:[{id:"with/slash",name:"Example"}]},
    {items:[{...valid,name:"line\nbreak"}]}, {items:Array.from({length:11},(_,n)=>({...valid,id:"id-"+n}))}]){
    assert.throws(()=>readDependentProfiles(payload),/Could not load dependent profiles/);
  }
});

test("dependent create must return a well-formed receipt for the exact consented name",async t=>{
  let receipt;
  t.mock.method(globalThis,"fetch",async ()=>Response.json(receipt,{status:201}));
  for(const answer of [null,{id:"person",name:"Different Name"},{id:"",name:"Chosen Name"},{id:"person!",name:"Chosen Name"}]){
    receipt=answer;
    await assert.rejects(createDependent("http://example.invalid","account-token","Chosen Name"));
  }
  receipt={id:"fresh-person",name:"Chosen Name"};
  assert.deepEqual(await createDependent("http://example.invalid","account-token"," Chosen Name "),receipt);
});
