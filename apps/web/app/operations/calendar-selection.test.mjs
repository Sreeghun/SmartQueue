import test from "node:test";
import assert from "node:assert/strict";
import { selectCalendarCandidate,currentCalendarCandidate } from "./calendar-selection-model.ts";
const source={id:"appointment-a",version:2,label:"Original appointment"};
const target={id:"slot-b",revision:"fixture-v1",label:"Alternative",selectable:true};
test("preview retains opaque identities and never implies confirmation",()=>{
  const selection=selectCalendarCandidate(source,[target],target.id);
  assert.deepEqual(selection,{sourceId:source.id,sourceVersion:2,candidateId:target.id,candidateRevision:target.revision});
  assert.deepEqual(currentCalendarCandidate(source,[target],selection),target);
});
test("invalid, ambiguous, unavailable and changed candidates are rejected",()=>{
  const selection=selectCalendarCandidate(source,[target],target.id);
  for(const candidates of [[],[target,target],[{...target,selectable:false}],[{...target,revision:""}]]){
    assert.equal(selectCalendarCandidate(source,candidates,target.id),null);
    assert.equal(currentCalendarCandidate(source,candidates,selection),null);
  }
  assert.equal(currentCalendarCandidate(source,[{...target,revision:"v2"}],selection),null);
  assert.equal(currentCalendarCandidate({...source,version:3},[target],selection),null);
  assert.equal(currentCalendarCandidate({...source,id:"another"},[target],selection),null);
});
