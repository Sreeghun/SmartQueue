import test from "node:test";
import assert from "node:assert/strict";
import {mergeCancellationReceiptReads} from "../lib/group-cancellation-lock.ts";

const members=[{id:"a",version:3,status:"confirmed"},{id:"b",version:5,status:"confirmed"}];
const cancelled=members.map(row=>({...row,status:"cancelled",version:row.version+1}));
const receipt={id:"group",items:members};
const completed={...receipt,items:cancelled};
const lock={phase:"uncertain",members};
const independent={phase:"uncertain",members:[{id:"c",version:1}]};
const locks={group:lock,other:independent};

test("only nonregressing, changed verified history releases the affected group lock",()=>{
  assert.equal(mergeCancellationReceiptReads(locks,[receipt],members),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[completed],members),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[completed],null),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[{...completed,items:[{...cancelled[0],version:2},cancelled[1]]}],cancelled),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[{...completed,items:[cancelled[0]]}],[cancelled[0]]),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[completed],[cancelled[0]]),locks);
  assert.equal(mergeCancellationReceiptReads(locks,[completed],[{...cancelled[0],status:"confirmed"},cancelled[1]]),locks);
  assert.deepEqual(mergeCancellationReceiptReads(locks,[completed],cancelled),{other:independent});
  const pending={group:{...lock,phase:"pending"}};
  assert.equal(mergeCancellationReceiptReads(pending,[completed],cancelled),pending);
});
