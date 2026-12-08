import {test} from "node:test";
import assert from "node:assert/strict";
import {archiveDependent, appointmentInput, createDependent, listDependents} from "../lib/dependents-api.ts";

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
