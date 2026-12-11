import test from "node:test";
import assert from "node:assert/strict";
import {beginPushChange,checkPushStatus,pushPreferenceMode,readPushState} from "../lib/push-preference.ts";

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

test("a stalled status request ends after ten seconds, aborts, and ignores late success",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const values=[];
  let receivedSignal,resolve;
  const cancel=checkPushStatus(signal=>{
    receivedSignal=signal;
    return new Promise(done=>{resolve=done;});
  },value=>values.push(value));
  t.mock.timers.tick(9999);
  assert.deepEqual(values,[]);
  assert.equal(receivedSignal.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(receivedSignal.aborted,true);
  assert.deepEqual(values,[null]);
  resolve({available:true,enabled:true});
  await Promise.resolve();
  assert.deepEqual(values,[null]);
  cancel();
});

test("cancelling on blur ignores that result while a new explicit check can settle",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const values=[];
  let oldSignal,resolveOld;
  const cancel=checkPushStatus(signal=>{
    oldSignal=signal;
    return new Promise(done=>{resolveOld=done;});
  },value=>values.push(value));
  cancel();
  assert.equal(oldSignal.aborted,true);
  resolveOld({available:true,enabled:true});
  const cancelRetry=checkPushStatus(async()=>({available:true,enabled:false}),value=>values.push(value));
  await Promise.resolve();
  assert.deepEqual(values,[{available:true,enabled:false}]);
  t.mock.timers.tick(10_000);
  assert.equal(values.length,1);
  cancelRetry();
});

test("a stalled change aborts before requesting reconciliation, without resubmitting",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let reconciliations=0;
  const change=beginPushChange(()=>{
    assert.equal(change.signal.aborted,true);
    reconciliations++;
  });
  t.mock.timers.tick(14_999);
  assert.equal(change.signal.aborted,false);
  t.mock.timers.tick(1);
  assert.equal(reconciliations,1);
  t.mock.timers.tick(30_000);
  assert.equal(reconciliations,1);
});

test("finishing or leaving the screen disarms the change deadline",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const unexpected=()=>assert.fail("No recovery from an expired scope");
  const completed=beginPushChange(unexpected);
  completed.finish();
  const blurred=beginPushChange(unexpected);
  blurred.cancel();
  t.mock.timers.tick(15_000);
  assert.equal(completed.signal.aborted,false);
  assert.equal(blurred.signal.aborted,true);
});
