import test from "node:test";
import assert from "node:assert/strict";
import {nativeSessionEndpoint,sessionVault,validNativeSession} from "../lib/native-session.ts";

const now=Date.parse("2026-12-08T12:55:00Z");
const base="https://winterfell.test";
const user="12345678-abcd-1234-abcd-123456789abc";
const session={access_token:"A".repeat(43),user_id:user,expires_at:new Date(now+60000).toISOString()};
const allow=async()=>"valid";

function store(){
  let data=null;
  return {
    available:async()=>true,
    read:async()=>data,
    write:async(_key,value)=>{data=value;},
    remove:async()=>{data=null;},
  };
}

test("browser and non-HTTPS origins never save or restore an encrypted native session",async()=>{
  assert.equal(nativeSessionEndpoint("http://winterfell.test"),null);
  assert.equal(nativeSessionEndpoint("https://user@winterfell.test"),null);
  assert.equal(nativeSessionEndpoint(base+"/api/?override=1"),null);
  assert.equal(nativeSessionEndpoint(base+"/api/"),base+"/api");
  const memoryOnly=sessionVault(null,base,()=>now);
  assert.equal(memoryOnly.enabled,false);
  assert.equal(await memoryOnly.save(session),false);
  assert.deepEqual(await memoryOnly.restore(()=>assert.fail("must not contact server")), {status:"empty"});
  const data=store();
  const insecure=sessionVault(data,"http://127.0.0.1:8000",()=>now);
  assert.equal(await insecure.save(session),false);
  assert.deepEqual(await insecure.restore(()=>assert.fail("must not contact server")), {status:"empty"});
  assert.equal(await data.read(),null);
});

test("HTTPS record is restored only after the server accepts the matching bearer",async()=>{
  const data=store(),vault=sessionVault(data,base,()=>now);
  assert.equal(await vault.save({...session,notStored:"private profile"}),true);
  assert.equal((await data.read()).includes("private profile"),false);
  assert.deepEqual(await vault.restore(async token=>{assert.equal(token,session.access_token);return "valid";}),
    {status:"restored",session});
  assert.deepEqual(await vault.restore(async()=>{throw new Error("server unreachable");}),{status:"retry"});
  assert.deepEqual(await vault.restore(async()=>"revoked"),{status:"empty"});
  assert.equal(await data.read(),null);
});

test("changed origin, malformed or expired records never contact a server",async()=>{
  const data=store(),vault=sessionVault(data,base,()=>now);
  await vault.save(session);
  assert.deepEqual(await sessionVault(data,"https://other.test",()=>now).restore(()=>assert.fail()),{status:"empty"});
  assert.equal(validNativeSession({...session,access_token:"not a server token"},now),false);
  await data.write("test","not json");
  assert.deepEqual(await vault.restore(()=>assert.fail()),{status:"empty"});
  await vault.save(session);
  assert.deepEqual(await sessionVault(data,base,()=>now+60001).restore(()=>assert.fail()),{status:"empty"});
});

test("expired during network verification is not restored",async()=>{
  const data=store();
  let time=now;
  const vault=sessionVault(data,base,()=>time);
  await vault.save(session);
  assert.deepEqual(await vault.restore(async()=>{time+=60001;return "valid";}),{status:"empty"});
});

test("clearing first invalidates the stored token even if deletion fails",async()=>{
  const data=store(),vault=sessionVault({...data,remove:async()=>{throw new Error("native error");}},base,()=>now);
  await vault.save(session);
  assert.equal(await vault.forget(),true);
  assert.equal(await data.read(),"signed-out");
  assert.deepEqual(await vault.restore(()=>assert.fail()),{status:"empty"});
});

test("persistence operations are serialized so late native writes cannot resurrect sign-out",async()=>{
  const data=store();
  let proceed;
  const wait=new Promise(resolve=>{proceed=resolve;});
  const vault=sessionVault({...data,write:async(...args)=>{await wait;return data.write(...args);}},base,()=>now);
  const save=vault.save(session),clear=vault.forget();
  proceed();
  assert.deepEqual(await Promise.all([save,clear]),[true,true]);
  assert.equal(await data.read(),null);
  assert.deepEqual(await vault.restore(allow),{status:"empty"});
});
