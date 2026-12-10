import test from "node:test";
import assert from "node:assert/strict";
import {displayTokens} from "./display-data.ts";

const row={token_number:42,counter:"Counter 1",state:"Called"};
test("waiting room consumes only the public token fields",()=>{
  assert.deepEqual(displayTokens({tokens:[{...row,customer_name:"private",phone:"private"}]}),[row]);
  const repeated={...row,state:"Called again"};
  assert.deepEqual(displayTokens({tokens:[{...repeated,booking_id:"private"}]}),[repeated]);
  const held={...row,state:"On hold"};
  assert.deepEqual(displayTokens({tokens:[{...held,reason:"private"}]}),[held]);
  assert.deepEqual(displayTokens({tokens:[]}),[]);
});
test("invalid snapshots fail closed instead of rendering arbitrary labels",()=>{
  for(const value of [null,{}, {tokens:null},{tokens:[{...row,counter:"Internal desk"}]},
    {tokens:[{...row,state:"Unknown"}]},{tokens:[{...row,token_number:0}]},
    {tokens:[row,row]}, {tokens:Array(101).fill(row)}])assert.throws(()=>displayTokens(value));
});
