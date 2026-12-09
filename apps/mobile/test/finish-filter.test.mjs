import assert from "node:assert/strict";
import {test} from "node:test";
import {estimatedFinishCutoff,fitsEstimatedFinish} from "../../../packages/schedule-client/finish-filter.ts";

test("finish-by cutoff follows the business-local date and rejects ambiguous or nonexistent clocks",()=>{
  assert.equal(estimatedFinishCutoff("2026-12-10","09:30","Asia/Kolkata"),Date.parse("2026-12-10T04:00:00Z"));
  assert.equal(estimatedFinishCutoff("2026-12-10","00:00","Asia/Kolkata"),Date.parse("2026-12-09T18:30:00Z"));
  assert.equal(estimatedFinishCutoff("2026-11-01","01:30","America/New_York"),null);
  assert.equal(estimatedFinishCutoff("2026-03-08","02:30","America/New_York"),null);
  assert.equal(estimatedFinishCutoff("2026-02-30","14:20","UTC"),null);
  assert.equal(estimatedFinishCutoff("2026-12-10","24:00","UTC"),null);
  assert.equal(estimatedFinishCutoff("2026-12-10","12:00","Invalid/Zone"),null);
});

test("uses the conservative upper end inclusively, never the optimistic estimate",()=>{
  const slot={starts_at:"2026-12-10T10:00:00Z",estimated_finish:"2026-12-10T10:30:00Z",
    upper_finish:"2026-12-10T10:45:00Z",available:true};
  const target=Date.parse(slot.upper_finish);
  assert.equal(fitsEstimatedFinish(slot,target),true);
  assert.equal(fitsEstimatedFinish(slot,target-1),false);
  assert.equal(fitsEstimatedFinish({...slot,upper_finish:"2026-12-11T00:00:00Z"},target),false);
  assert.equal(fitsEstimatedFinish({...slot,upper_finish:"2026-12-10T10:29:00Z"},target),false);
  assert.equal(fitsEstimatedFinish({...slot,estimated_finish:""},target),false);
  assert.equal(fitsEstimatedFinish({...slot,available:false},target),false);
});
