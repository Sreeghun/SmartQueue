/** Check a recorded disposable timing summary; never qualify a production SLO. */
import {readFileSync} from "node:fs";

const goals = {reads:500,bookings:1000};
const sha = /^[0-9a-f]{40}$/;
const finiteDuration = value=>typeof value==="number" && Number.isFinite(value) && value>=0;

function inspectRun(run) {
  const reasons=[];
  const {reads,bookings,comparison_evidence:evidence}=run ?? {};
  const workload=reads?.count===80 && reads.catalog?.count===60 && reads.staff_queue?.count===20 && bookings?.count===20;
  if (!workload) reasons.push("workload_mix_mismatch");
  if (run?.cli_exit!==0 || run?.unexpected_errors!==0 || run?.unexpected_error_pct!==0 ||
      !Array.isArray(run?.unexpected_statuses) || run.unexpected_statuses.length ||
      reads?.invalid_responses!==0 || bookings?.confirmed!==20 || bookings.invalid_receipts!==0 ||
      bookings.duplicate_booking_ids!==0 || bookings.duplicate_tokens!==0) reasons.push("request_or_receipt_integrity_failure");
  if (evidence?.usable_for_matched_local_comparison!==true || evidence.production_slo_evidence!==false ||
      !Array.isArray(evidence.reasons) || evidence.reasons.length) reasons.push("comparison_evidence_ineligible");
  if (![reads, bookings].every(group=>finiteDuration(group?.p95_ms) && finiteDuration(group?.p50_ms)
      && group.p50_ms<=group.p95_ms)) reasons.push("invalid_percentiles");
  if (!(run?.profile==="burst" && run.concurrency===100
      || run?.profile==="serial-by-route" && run.concurrency===1)) reasons.push("profile_or_concurrency_mismatch");
  const eligible=reasons.length===0;
  return {
    profile:["burst","serial-by-route"].includes(run?.profile) ? run.profile : null,
    eligible_for_local_comparison:eligible, reasons,
    targets:eligible ? {
      reads:{p95_ms:reads.p95_ms,target_ms:goals.reads,met:reads.p95_ms<goals.reads},
      bookings:{p95_ms:bookings.p95_ms,target_ms:goals.bookings,met:bookings.p95_ms<goals.bookings},
    } : null,
  };
}

function inspect(path, revision) {
  const receipt=JSON.parse(readFileSync(path,"utf8"));
  if (!sha.test(revision) || receipt?.revision!==revision || receipt.local_synthetic_only!==true)
    throw new Error("Expected the exact recorded revision and explicit local synthetic scope.");
  const runs=Array.isArray(receipt.reports) && !Object.hasOwn(receipt,"report") ? receipt.reports
    : receipt.report && !Object.hasOwn(receipt,"reports") ? [receipt.report] : [];
  if (!runs.length || runs.length>32) throw new Error("Expected one receipt report format with 1–32 runs.");
  return {revision,basis:"recorded-local-synthetic-summary-not-independent-verification",
    production_slo_evidence:false,runs:runs.map(inspectRun)};
}

if (process.argv.length!==4) {
  console.error("Usage: node scripts/check-local-timing-receipt.mjs <receipt.json> <full-revision>");
  process.exitCode=2;
} else {
  try {
    const result=inspect(process.argv[2],process.argv[3]);
    console.log(JSON.stringify(result,null,2));
    // Target misses are valid diagnostic evidence; inconsistent input is not.
    if (result.runs.some(run=>!run.eligible_for_local_comparison)) process.exitCode=1;
  } catch (error) {
    console.error("Timing receipt rejected:",error.code || error instanceof SyntaxError ? "Could not read the receipt." : error.message);
    process.exitCode=1;
  }
}
