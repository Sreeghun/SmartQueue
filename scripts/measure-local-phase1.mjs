import {performance} from "node:perf_hooks";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:8190/api/v1";
const bookingId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const serverTimingKeys = ["wf_admission", "wf_app", "wf_db_acquire", "wf_sql"];
const bookingServerTimingKeys = [...serverTimingKeys, "wf_booking_tenant_acquire", "wf_booking_locked_commit"];
const includeServerTiming = process.env.WINTERFELL_BENCH_SERVER_TIMING === "yes";

// Only the disposable server's narrow, numeric interface is supported. No
// raw header text, descriptions, or unknown metric values reach the report.
const timingKeys = booking => booking ? bookingServerTimingKeys : serverTimingKeys;

export function readServerTiming(header, {booking = false} = {}) {
  const timings = {};
  if (typeof header !== "string") return timings;
  const allowed = timingKeys(booking);
  for (const raw of header.split(",")) {
    const member = raw.trim();
    const name = /^[^;\s=]+/.exec(member)?.[0];
    if (!allowed.includes(name)) continue;
    const duration = /^;\s*dur\s*=\s*([0-9]+(?:\.[0-9]+)?)$/.exec(member.slice(name.length).trim());
    const value = duration ? Number(duration[1]) : NaN;
    timings[name] = !Object.hasOwn(timings, name) && Number.isFinite(value) ? value : null;
  }
  return timings;
}

export async function measureResponse(send, now = () => performance.now(), {serverTiming = false, booking = false} = {}) {
  const started = now();
  try {
    const res = await send();
    const headersAt = now();
    const headers_ms = headersAt - started;
    const serverPhases = () => serverTiming
      ? {server_timing: readServerTiming(res.headers?.get("server-timing"), {booking})} : {};
    try {
      const body = await res.json();
      const ended = now();
      return {status: res.status, body, ms: ended - started, headers_ms, body_json_ms: ended - headersAt, ...serverPhases()};
    } catch {
      // Headers were seen, but the response body did not complete or parse.
      return {status: res.status, body: null, ms: now() - started, headers_ms, body_json_ms: null, ...serverPhases()};
    }
  } catch {
    return {status: 0, ms: now() - started, body: null, headers_ms: null, body_json_ms: null};
  }
}

function request(path, method = "GET", headers = {}, payload) {
  return measureResponse(() => fetch(base + path, {
    method, headers: { ...headers, ...(payload === undefined ? {} : {"Content-Type": "application/json"}) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(15000), redirect: "error",
  }), undefined, {serverTiming: includeServerTiming, booking: path === "/schedule/bookings" && method === "POST"});
}
async function fixture(path, method, headers, payload, status) {
  const got = await request(path,method,headers,payload);
  assert.equal(got.status,status, method+" "+path);
  return got.body;
}
async function actor(mockOtp) {
  const challenge = await fixture("/auth/register","POST",{},{
    channel:"email",identifier:"wf-bench-"+randomUUID()+"@example.com"
  },202);
  const signed = await fixture("/auth/verify-otp","POST",{},{
    challenge_id:challenge.challenge_id,code:mockOtp
  },200);
  return {Authorization:"Bearer "+signed.access_token};
}
async function tenantFixture(start, mockOtp, {customersPerTenant=4, slotsPerTenant=10, reuseOwnerAsCustomer=false} = {}) {
  const owner = await actor(mockOtp);
  const tenant = await fixture("/tenants","POST",owner,{
    name:"Synthetic workload studio",slug:"wf-"+randomUUID(),category:"salon",timezone:"Asia/Kolkata"
  },201);
  const staff = {...owner,"X-Tenant-ID":tenant.id};
  const service = await fixture("/services","POST",staff,{name:"Benchmark appointment",duration_min:15,capacity:1},201);
  const pro = await fixture("/schedule/professionals","POST",staff,{name:"Synthetic specialist",specialty:"Benchmark"},201);
  // In controlled layouts owner accounts are the first self-booking actors
  // in their batches, keeping setup at 20 unique registrations total.
  const customers = reuseOwnerAsCustomer ? [owner] : [];
  while (customers.length < customersPerTenant) customers.push(await actor(mockOtp));
  const slots = [];
  for (let n = 0; n < slotsPerTenant; n++) {
    slots.push(await fixture("/schedule/slots","POST",staff,{
      service_id:service.id,professional_id:pro.id, starts_at:new Date(start + n*20*60000).toISOString(),
      allocation:"appointment",published:true,buffer_min:0,
    },201));
  }
  return {tenant:tenant.id,staff,customers,slots};
}
function percentile(data,p,key = "ms") {
  const ms = data.map(result=>result[key]).sort((a,b)=>a-b);
  if (!ms.length) return null;
  const value = ms[Math.max(0,Math.ceil(ms.length*p)-1)];
  return value <= Number.MAX_VALUE / 10 ? Math.round(value*10)/10 : value;
}

export function phaseStats(rows, key) {
  const sampled = rows.filter(row => Number.isFinite(row[key]) && row[key] >= 0);
  return {count: sampled.length, p50_ms: percentile(sampled, .5, key), p95_ms: percentile(sampled, .95, key)};
}

// Subtract only the two consecutive server intervals from the same attempt.
// This remainder can include client/runtime scheduling, transport and work
// before ASGI admission. It is not a measurement of any one of those stages.
// SQL, locks and checkout overlap the app interval and are never subtracted.
export function unattributedHeaderStats(rows) {
  const samples = [];
  let missing_count = 0, invalid_count = 0;
  const duration = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
  for (const row of rows) {
    const headers = row.headers_ms;
    const admission = row.server_timing?.wf_admission;
    const app = row.server_timing?.wf_app;
    // The parser represents a present but malformed header member as null.
    if ([admission, app].some(value => value !== undefined && !duration(value))
        || (headers != null && !duration(headers))) {
      invalid_count++;
    } else if (headers == null || admission === undefined || app === undefined) {
      missing_count++;
    } else {
      const server = admission + app;
      // Even a slight negative (e.g. server duration rounding) is not evidence
      // of measured zero; exclude it rather than clamping or filling in.
      if (!Number.isFinite(server) || server > headers) invalid_count++;
      else samples.push({ms: headers - server});
    }
  }
  return {...phaseStats(samples, "ms"), missing_count, invalid_count};
}

// Count which interval was larger on each attempt with a valid, matched
// header observation. Unlike a comparison of separate p95s, this answers
// whether the admission-heavy behavior was widespread in the whole cohort.
export function pairedAdmissionStats(rows) {
  const stats = {paired:0,missing:0,invalid:0,admission_longer:0,application_longer:0,
    equal:0,admission_majority_of_header_time:0};
  const valid = value => typeof value==="number" && Number.isFinite(value) && value>=0;
  for (const row of rows) {
    const header = row.headers_ms;
    const admission = row.server_timing?.wf_admission;
    const app = row.server_timing?.wf_app;
    if ((header != null && !valid(header))
      || [admission,app].some(value=>value!==undefined && !valid(value))) stats.invalid++;
    else if (header == null || admission===undefined || app===undefined) stats.missing++;
    else if (admission+app>header) stats.invalid++;
    else {
      stats.paired++;
      stats[admission>app ? "admission_longer" : admission<app ? "application_longer" : "equal"]++;
      if (admission>header/2) stats.admission_majority_of_header_time++;
    }
  }
  return stats;
}

function clientPhases(rows) {
  return {headers: phaseStats(rows, "headers_ms"), body_json: phaseStats(rows, "body_json_ms"),
    ...(includeServerTiming ? {unattributed_to_headers: unattributedHeaderStats(rows)} : {})};
}
// Each metric has its own observed population. These dimensions are not
// additive: driver SQL time includes waiting for database round trips, and
// does not isolate database lock time or CPU time.
export function serverPhaseStats(rows, {booking = false} = {}) {
  return Object.fromEntries(timingKeys(booking).map(key => {
    const metric = rows.map(row => ({ms:row.server_timing?.[key]}));
    const stats = phaseStats(metric, "ms");
    const invalid_count = metric.filter(row => row.ms === null).length;
    return [key, {...stats, invalid_count, missing_count: rows.length-stats.count-invalid_count}];
  }));
}

// Attribute phases using the same slow attempts, rather than comparing
// independent p95s that can belong to entirely different requests.
export function slowAttemptDiagnostics(rows, {booking = false} = {}) {
  const durations = rows.map(row=>row.ms).filter(ms=>Number.isFinite(ms) && ms>=0).sort((a,b)=>b-a);
  const threshold = durations[Math.ceil(durations.length*.05)-1];
  // Include all ties at the cutoff so reported phases never depend on ordering
  // of otherwise equally slow attempts. Failed attempts remain in the cohort.
  const tail = threshold===undefined ? [] : rows.filter(row=>Number.isFinite(row.ms) && row.ms>=threshold);
  return {
    basis:"slowest-five-percent-of-observed-local-attempts-including-cutoff-ties",
    attempts:tail.length, unexpected_statuses:tail.filter(row=>row.status!==row.expected).length,
    end_to_end:phaseStats(tail,"ms"), headers:phaseStats(tail,"headers_ms"),
    same_attempt_server_phases:serverPhaseStats(tail,{booking}),
  };
}

// These are synthetic fixture IDs, not output data. Serial catalog reads
// finish before the first write. In a burst only slots not targeted by any
// booking are guaranteed to remain publicly available through every read.
export function catalogExpectations(tenants, jobs, profile) {
  const possibleBookings = new Set(jobs.filter(row=>row.kind==="bookings").map(row=>row.slotId));
  return new Map(tenants.map(tenant=>{
    const all = new Set(tenant.slots.map(slot=>slot.id));
    const required = new Set([...all].filter(id=>profile==="serial-by-route" || !possibleBookings.has(id)));
    return [tenant.tenant,{all,required}];
  }));
}

// Keep all attempts in latency statistics, but only count matching receipts
// as confirmed. A missing or wrong receipt is not proof the write did not commit.
export function classifyResults(rows, catalogFixture) {
  const unexpected = [];
  const bookings = [];
  const invalidReceipts = [];
  const invalidReads = [];
  for (const row of rows) {
    if (row.status !== row.expected) {
      unexpected.push(row);
      continue;
    }
    if (row.kind === "reads") {
      const entries = row.body;
      const catalog = row.route === "catalog";
      const fixture = catalogFixture?.get(row.tenant);
      const seen = new Set(), tokens = new Set();
      const scoped = Array.isArray(entries) && entries.every(entry => {
        const slot = catalog ? entry : entry?.slot;
        if (typeof slot?.id !== "string" || !slot.id.length || slot.tenant_id !== row.tenant
            || (catalogFixture && !fixture?.all.has(slot.id))) return false;
        if (catalog) {
          if (seen.has(slot.id)) return false;
          seen.add(slot.id);
          return true;
        }
        // The board can contain different bookings for a reused slot. Only
        // booking identity and the per-business token must be unique here.
        if (typeof entry.id !== "string" || !bookingId.test(entry.id) || seen.has(entry.id)
            || !Number.isSafeInteger(entry.token_number) || entry.token_number < 1
            || tokens.has(entry.token_number)) return false;
        seen.add(entry.id);
        tokens.add(entry.token_number);
        return true;
      }) && (!catalog || !catalogFixture || (fixture && [...fixture.required].every(id=>seen.has(id))));
      // An empty catalog is valid only when nothing is guaranteed to remain.
      // Queue results have no analogous visibility lower bound in a burst.
      if (!scoped) {
        invalidReads.push(row);
        unexpected.push(row);
      }
      continue;
    }
    const receipt = row.body;
    if (receipt?.status !== "confirmed" || typeof receipt.id !== "string" || !bookingId.test(receipt.id) ||
        !receipt.slot || receipt.slot.id !== row.slotId || receipt.slot.tenant_id !== row.tenant ||
        !Number.isSafeInteger(receipt.token_number) || receipt.token_number < 1) {
      invalidReceipts.push(row);
      unexpected.push(row);
      continue;
    }
    bookings.push(row);
  }
  return {unexpected, bookings, invalidReceipts, invalidReads};
}

export function bookingIntegrity(bookings) {
  const ids = new Set(bookings.map(row => row.body.id));
  const tokens = new Set(bookings.map(row => row.tenant + ":" + row.body.token_number));
  return {duplicate_booking_ids: bookings.length - ids.size, duplicate_tokens: bookings.length - tokens.size};
}

export function checkCatalogWarmup(response, tenants) {
  if (response.status !== 200) {
    throw new Error(`Catalog warm-up failed (HTTP status ${response.status || "unavailable"}); timed workload not started.`);
  }
  const expected = new Map(tenants.map(tenant => [tenant.tenant, new Set(tenant.slots.map(slot => slot.id))]));
  if (expected.size === 2 && tenants.length === 2 && Array.isArray(response.body) && response.body.length === expected.size) {
    for (const row of response.body) {
      if (!expected.get(row?.tenant_id)?.has(row.id)) break;
      expected.delete(row.tenant_id);
    }
    if (!expected.size) return;
  }
  throw new Error("Catalog warm-up did not match the disposable fixtures; timed workload not started.");
}

export function benchmarkProfile(value) {
  if (value === undefined || value === "burst") return "burst";
  if (value === "serial-by-route") return "serial-by-route";
  throw new Error("WINTERFELL_BENCH_PROFILE must be burst or serial-by-route; timed workload not started.");
}

export function benchmarkTenantLayout(value, profile) {
  if (value === undefined) return undefined;
  if (!["spread", "concentrated-first", "concentrated-second"].includes(value)) {
    throw new Error("WINTERFELL_BENCH_TENANT_LAYOUT must be spread, concentrated-first or concentrated-second; timed workload not started.");
  }
  if (benchmarkProfile(profile) !== "burst") {
    throw new Error("WINTERFELL_BENCH_TENANT_LAYOUT is supported only for burst; timed workload not started.");
  }
  return value;
}

export function timedJobs(tenants, send = request, layout) {
  const jobs = [];
  for (const [batch,t] of tenants.entries()) {
    for (let i=0;i<30;i++) jobs.push({kind:"reads",route:"catalog",tenant:t.tenant,expected:200,run:()=>send("/schedule/catalog?tenant_id="+t.tenant+"&limit=20")});
    for (let i=0;i<10;i++) jobs.push({kind:"reads",route:"staff_queue",tenant:t.tenant,expected:200,run:()=>send("/schedule/queue", "GET", t.staff)});
    for (let i=0;i<10;i++) {
      const target = layout === "concentrated-first" ? tenants[0] : layout === "concentrated-second" ? tenants[1] : t;
      const slotIndex = layout === undefined ? i : batch*10+i;
      const headers={...t.customers[layout === undefined ? i%t.customers.length : i],"Idempotency-Key":randomUUID()};
      const slotId = target.slots[slotIndex].id;
      jobs.push({kind:"bookings",expected:201,tenant:target.tenant,slotId,
        run:()=>send("/schedule/bookings","POST",headers,{slot_id:slotId})});
    }
  }
  return jobs;
}

const serialRouteRank = new Map([["catalog",0],["staff_queue",1],["bookings",2]]);

export async function runTimedJobs(jobs, orderedProfile) {
  const profile = benchmarkProfile(orderedProfile);
  const run = async job => ({...job,...await job.run()});
  if (profile === "burst") return Promise.all(jobs.map(run));
  // Stable sort preserves the former order within each route. Await full
  // response parsing before starting the next individual request.
  const routeRank = job => serialRouteRank.get(job.kind === "bookings" ? job.kind : job.route);
  if (jobs.some(job => routeRank(job) === undefined)) throw new Error("Unknown timed route.");
  const rows = [];
  for (const job of [...jobs].sort((a,b) => routeRank(a)-routeRank(b))) rows.push(await run(job));
  return rows;
}

export function comparisonEvidence(rows, {unexpected, bookings}, integrity) {
  const catalog = rows.filter(row => row.route === "catalog").length;
  const queue = rows.filter(row => row.route === "staff_queue").length;
  const bookingAttempts = rows.filter(row => row.kind === "bookings").length;
  const reasons = [];
  if (rows.length !== 100 || catalog !== 60 || queue !== 20 || bookingAttempts !== 20)
    reasons.push("unexpected_workload_mix");
  if (unexpected.length) reasons.push("request_or_response_failure");
  if (bookings.length !== 20) reasons.push("incomplete_booking_confirmations");
  if (integrity.duplicate_booking_ids || integrity.duplicate_tokens) reasons.push("duplicate_booking_receipts");
  return {usable_for_matched_local_comparison:reasons.length===0,reasons,
    production_slo_evidence:false};
}

async function measure() {
  if (process.env.WINTERFELL_BENCH_DISPOSABLE_TEST !== "yes")
    throw new Error("Run only against the dedicated disposable WINTERFELL API launcher.");
  const selectedProfile = process.env.WINTERFELL_BENCH_PROFILE;
  const profile = benchmarkProfile(selectedProfile);
  const layout = benchmarkTenantLayout(process.env.WINTERFELL_BENCH_TENANT_LAYOUT, profile);
  const mockOtp = process.env.SMARTQUEUE_MOCK_OTP_CODE;
  if (!/^\d{6}$/.test(mockOtp ?? "")) throw new Error("Synthetic OTP not configured.");

  const now = Date.now();
  const hour = 3600000;
  // Within the same UTC hour, explicit-layout runs seed the same slot timestamps.
  const start = layout === undefined ? now+2*hour : (Math.floor(now/hour)+3)*hour;
  const fixtureShape = layout === undefined ? undefined : {customersPerTenant:10, slotsPerTenant:20, reuseOwnerAsCustomer:true};
  const tenants = [await tenantFixture(start, mockOtp, fixtureShape),await tenantFixture(start, mockOtp, fixtureShape)];
  checkCatalogWarmup(await request("/schedule/catalog?limit=20&one_per_business=true"), tenants);
  const jobs = timedJobs(tenants, request, layout);
  const expectedCatalog = catalogExpectations(tenants,jobs,profile);
  const began = performance.now();
  const rows=await runTimedJobs(jobs,profile);
  const {unexpected, bookings, invalidReceipts, invalidReads} = classifyResults(rows, expectedCatalog);
  const rowsOf = kind => rows.filter(row=>row.kind===kind);
  const timedServerPhases = (data, booking = false) => includeServerTiming ? {server_phases:serverPhaseStats(data, {booking}),paired_admission:pairedAdmissionStats(data),slow_attempts:slowAttemptDiagnostics(data,{booking})} : {};
  const readStats = (data, route = false) => ({count:data.length,p50_ms:percentile(data,.5),
    p95_ms:percentile(data,.95),client_phases:clientPhases(data),...(route ? timedServerPhases(data) : {})});
  const integrity = bookingIntegrity(bookings);
  const evidence = comparisonEvidence(rows, {unexpected, bookings}, integrity);
  const invalidReadRows = new Set(invalidReads);
  const responseRows = route => {
    const counts = rows.filter(row=>row.route===route && row.status===row.expected && !invalidReadRows.has(row))
      .map(row=>row.body.length);
    return {count:counts.length, min:counts.length?Math.min(...counts):null, max:counts.length?Math.max(...counts):null,
      total:counts.reduce((sum,value)=>sum+value,0)};
  };
  console.log(JSON.stringify({
    environment:profile==="burst"
      ?"loopback HTTP, disposable PostgreSQL, 2 synthetic tenants, 100 simultaneous requests"
      :"loopback HTTP, disposable PostgreSQL, 2 synthetic tenants, 100 sequential requests",
    ...(selectedProfile===undefined ? {} : {profile,concurrency:profile==="burst"?100:1}),
    ...(layout===undefined ? {} : {tenant_layout:layout,booking_attempts_by_tenant:{
      first:rowsOf("bookings").filter(row=>row.tenant===tenants[0].tenant).length,
      second:rowsOf("bookings").filter(row=>row.tenant===tenants[1].tenant).length,
    },read_response_rows:{catalog:responseRows("catalog"),staff_queue:responseRows("staff_queue")}}),
    comparison_evidence:evidence,elapsed_ms:Math.round(performance.now()-began),unexpected_errors:unexpected.length,
    unexpected_statuses:unexpected.map(row=>row.status), unexpected_error_pct:unexpected.length/rows.length*100,
    reads:{...readStats(rowsOf("reads")),invalid_responses:invalidReads.length,catalog:readStats(rows.filter(row=>row.route==="catalog"),true),
      staff_queue:readStats(rows.filter(row=>row.route==="staff_queue"),true)},
    bookings:{count:rowsOf("bookings").length,confirmed:bookings.length,invalid_receipts:invalidReceipts.length,p50_ms:percentile(rowsOf("bookings"),.5),
      p95_ms:percentile(rowsOf("bookings"),.95),client_phases:clientPhases(rowsOf("bookings")),...timedServerPhases(rowsOf("bookings"), true),...integrity},
  }));
  if (!evidence.usable_for_matched_local_comparison) process.exitCode=1;
}

if (import.meta.main) await measure();
