import assert from "node:assert/strict";
import test from "node:test";
import {watchAndroidQrFocus} from "../lib/appointment-check-in.ts";

test("Android focus loss blocks QR issuance and clears private state until an explicit action",()=>{
  const blurred={current:false},events=new Map();
  let clears=0;
  const cleanup=watchAndroidQrFocus((event,callback)=>{
    events.set(event,callback);
    return {remove:()=>events.delete(event)};
  },blurred,()=>{assert.equal(blurred.current,true);clears++;});
  events.get("blur")();
  assert.equal(blurred.current,true);
  assert.equal(clears,1);
  events.get("focus")();
  assert.equal(blurred.current,false);
  assert.equal(clears,1);
  events.get("blur")();
  assert.equal(clears,2);
  cleanup();
  assert.equal(events.size,0);
});
