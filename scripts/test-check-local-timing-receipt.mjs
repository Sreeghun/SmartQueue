import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const script=fileURLToPath(new URL("./check-local-timing-receipt.mjs",import.meta.url));
const revision="a".repeat(40);
const valid=()=>({
  profile:"burst",concurrency:100,cli_exit:0,
  unexpected_errors:0,unexpected_error_pct:0,unexpected_statuses:[],
  comparison_evidence:{usable_for_matched_local_comparison:true,production_slo_evidence:false,reasons:[]},
  reads:{count:80,catalog:{count:60},staff_queue:{count:20},invalid_responses:0,p50_ms:20,p95_ms:500},
  bookings:{count:20,confirmed:20,invalid_receipts:0,duplicate_booking_ids:0,duplicate_tokens:0,p50_ms:50,p95_ms:1001},
});
function check(t, receipt, expected=revision) {
  const dir=mkdtempSync(join(tmpdir(),"wf-timing-receipt-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"receipt.json");
  writeFileSync(file,JSON.stringify(receipt));
  const run=spawnSync(process.execPath,[script,file,expected],{encoding:"utf8",timeout:5000});
  return {...run,report:run.stdout ? JSON.parse(run.stdout) : undefined};
}

test("reports target misses as eligible diagnostic evidence, not production evidence",t=>{
  const run=check(t,{revision,local_synthetic_only:true,report:valid()});
  assert.equal(run.status,0,run.stderr);
  assert.equal(run.report.production_slo_evidence,false);
  assert.equal(run.report.runs[0].eligible_for_local_comparison,true);
  assert.deepEqual(run.report.runs[0].targets,{
    reads:{p95_ms:500,target_ms:500,met:false}, bookings:{p95_ms:1001,target_ms:1000,met:false},
  });
});

test("withholds favorable percentiles for inconsistent fixture data",t=>{
  const a=valid();
  a.reads.catalog.count=59;
  a.reads.p95_ms=40;
  a.bookings.p95_ms=60;
  a.bookings.duplicate_tokens=1;
  const b=valid();
  b.bookings.p95_ms=-1;
  b.comparison_evidence.usable_for_matched_local_comparison=false;
  const run=check(t,{revision,local_synthetic_only:true,reports:[a,b]});
  assert.equal(run.status,1,run.stderr);
  assert.deepEqual(run.report.runs.map(x=>x.targets),[null,null]);
  assert.deepEqual(run.report.runs.map(x=>x.reasons),[
    ["workload_mix_mismatch","request_or_receipt_integrity_failure"],
    ["comparison_evidence_ineligible","invalid_percentiles"],
  ]);
});

test("requires the exact revision, local scope and an unambiguous envelope",t=>{
  for(const receipt of [
    {revision:"b".repeat(40),local_synthetic_only:true,report:valid()},
    {revision,local_synthetic_only:false,report:valid()},
    {revision,local_synthetic_only:true,report:valid(),reports:[valid()]},
  ]) {
    const result=check(t,receipt);
    assert.equal(result.status,1,result.stderr);
    assert.equal(result.report,undefined);
  }
});
