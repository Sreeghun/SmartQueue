import test from "node:test";
import assert from "node:assert/strict";
import {listAccountSessions,revokeAccountSession,validateSessions} from "../lib/account-sessions.ts";

const current={session_id:"11111111-1111-4111-8111-111111111111",created_at:"2026-12-09T10:00:00Z",expires_at:"2026-12-09T10:30:00Z",current:true};
const other={...current,session_id:"22222222-2222-4222-8222-222222222222",current:false};
test("session rows are bounded and require exactly one current credential",()=>{
  assert.deepEqual(validateSessions([{...current,token_digest:"ignored"},other]),[current,other]);
  for(const value of [null,[],[other],[current,current],[current,{...other,current:true}],[current,{...other,session_id:"../logout"}],[{...current,expires_at:"invalid"}],Array(51).fill(current)]){
    assert.throws(()=>validateSessions(value));
  }
});
test("session management is bearer-only, reads and explicit revocation use distinct paths",async t=>{
  const calls=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    calls.push({url,init});
    return new Response(JSON.stringify(init.method==="POST"?{status:"revoked"}:[current,other]));
  });
  const base="https://winterfell.test";
  const ctrl=new AbortController();
  assert.deepEqual(await listAccountSessions(base,"synthetic",ctrl.signal),[current,other]);
  await assert.rejects(revokeAccountSession(base,"synthetic",current));
  await assert.rejects(revokeAccountSession(base,"synthetic",{...other,session_id:"../logout"}));
  await revokeAccountSession(base,"synthetic",other,ctrl.signal);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,base+"/api/v1/auth/sessions");
  assert.equal(calls[1].url,base+"/api/v1/auth/sessions/"+other.session_id+"/revoke");
  assert.deepEqual(calls.map(c=>c.init.method),["GET","POST"]);
  for(const {init} of calls){assert.equal(init.headers.Authorization,"Bearer synthetic");assert.equal(init.signal,ctrl.signal);assert.equal(init.cache,"no-store");assert.equal(init.credentials,"omit");assert.equal(init.redirect,"error");assert.equal(init.body,undefined);}
});
test("unconfirmed or unauthorized revocation remains a failure",async t=>{
  t.mock.method(globalThis,"fetch",async()=>new Response(JSON.stringify({status:"unknown"})));
  await assert.rejects(revokeAccountSession("https://winterfell.test","synthetic",other),/not confirmed/);
  t.mock.restoreAll();
  t.mock.method(globalThis,"fetch",async()=>new Response(JSON.stringify({code:"INVALID_SESSION"}),{status:401}));
  await assert.rejects(listAccountSessions("https://winterfell.test","synthetic"),e=>e.status===401);
});
