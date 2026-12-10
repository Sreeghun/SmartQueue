import test from "node:test";
import assert from "node:assert/strict";
import {pushPreferenceMode,readPushState} from "../lib/push-preference.ts";

test("browser stays informational even with a configured build",()=>{
  assert.equal(pushPreferenceMode("web","fixture-project"),"browser");
  assert.equal(pushPreferenceMode("android","   "),"unconfigured");
  assert.equal(pushPreferenceMode("ios",undefined),"unconfigured");
  assert.equal(pushPreferenceMode("android","fixture-project"),"native");
});

test("only validated states and matching mutation receipts can enable a preference control",()=>{
  assert.deepEqual(readPushState({available:true,enabled:true,extra:"discarded"},true),{available:true,enabled:true});
  assert.deepEqual(readPushState({available:false,enabled:false},false),{available:false,enabled:false});
  for(const value of [null,{},[],{available:true,enabled:"false"},{available:false,enabled:true}]){
    assert.throws(()=>readPushState(value),/Invalid push settings/);
  }
  assert.throws(()=>readPushState({available:true,enabled:false},true),/Invalid push settings/);
  assert.throws(()=>readPushState({available:true,enabled:true},false),/Invalid push settings/);
});
