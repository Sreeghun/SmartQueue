import {pairedAdmissionStats} from "./measure-local-phase1.mjs";
import {slowAttemptDiagnostics} from "./measure-local-phase1.mjs";
import {comparisonEvidence} from "./measure-local-phase1.mjs";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {benchmarkProfile, runTimedJobs, timedJobs, bookingIntegrity, catalogExpectations, checkCatalogWarmup, classifyResults, measureResponse, phaseStats, readServerTiming, serverPhaseStats, unattributedHeaderStats} from "./measure-local-phase1.mjs";

function booking(body, status = 201) {
  return {kind: "bookings", status, expected: 201, tenant: "expected-tenant", slotId: "expected-slot", body, ms: 60};
}

const id = value => "00000000-0000-4000-8000-" + String(value).padStart(12, "0");

function receipt(overrides) {
  return {id: id(1), status: "confirmed", token_number: 1, slot: {id: "expected-slot", tenant_id: "expected-tenant"}, ...overrides};
}

test("counts only successful bookings with a matching confirmed receipt", () => {
  const valid = booking(receipt());
  const invalid = [
    booking(null),
    booking(receipt({status: "cancelled"})),
    booking(receipt({slot: {id: "wrong-slot", tenant_id: "expected-tenant"}})),
    booking(receipt({slot: {id: "expected-slot", tenant_id: "wrong-tenant"}})),
    booking(receipt({token_number: "1"})),
    booking(receipt({token_number: 0})),
    booking(receipt({id: undefined})),
    booking(receipt({id: "not-a-booking-uuid"})),
  ];
  const results = classifyResults([valid, ...invalid]);
  assert.deepEqual(results.bookings, [valid]);
  assert.deepEqual(results.invalidReceipts, invalid);
  assert.deepEqual(results.unexpected, invalid);
});

test("transport and HTTP failures stay distinct from invalid successful receipts", () => {
  const timeout = booking(null, 0);
  const rejected = booking(null, 503);
  const read = {kind: "reads", route: "catalog", status: 200, expected: 200, body: []};
  assert.deepEqual(classifyResults([timeout, rejected, read]), {
    bookings: [], invalidReceipts: [], invalidReads: [], unexpected: [timeout, rejected],
  });
});

test("only a complete isolated catalog warm-up can enter timed measurement", () => {
  const a = {tenant_id: "tenant-a", id: "slot-a"};
  const b = {tenant_id: "tenant-b", id: "slot-b"};
  const tenants = [a, b].map(row => ({tenant: row.tenant_id, slots: [{id: row.id}]}));
  assert.doesNotThrow(() => checkCatalogWarmup({status: 200, body: [b, a]}, tenants));
  for (const body of [null, [a], [a, a], [a, null], [a, b, a], [a, {...b, id: "wrong-slot"}]]) {
    assert.throws(() => checkCatalogWarmup({status: 200, body}, tenants),
      /^Error: Catalog warm-up did not match the disposable fixtures; timed workload not started\.$/);
  }
  for (const status of [0, 503]) {
    assert.throws(() => checkCatalogWarmup({status, body: [a, b]}, tenants),
      /Catalog warm-up failed .*; timed workload not started\./);
  }
});

test("counts malformed or mismatched timed reads as unexpected despite HTTP 200", () => {
  const catalog = body => ({kind: "reads", route: "catalog", status: 200,
    expected: 200, tenant: "tenant-a", body});
  const queue = body => ({...catalog(body), route: "staff_queue"});
  const slot = {id: "slot-a", tenant_id: "tenant-a"};
  const bookingRow = {id: id(1), token_number: 1, slot};
  const malformed = [catalog(null), catalog({}), catalog([null]), queue([{id: "booking"}]),
    catalog([{...slot, tenant_id: "tenant-b"}]),
    queue([{...bookingRow, slot: {...slot, tenant_id: "tenant-b"}}])];
  const results = classifyResults([
    catalog([]), catalog([slot]), queue([]), queue([bookingRow]), ...malformed,
  ]);
  assert.deepEqual(results.invalidReads, malformed);
  assert.deepEqual(results.unexpected, malformed);
  assert.deepEqual(results.invalidReceipts, []);
});

test("staff boards reject repeated booking IDs, token numbers and unseeded inventory", () => {
  const slot = {id: "slot-a", tenant_id: "tenant-a"};
  const first = {id: id(1), token_number: 1, slot};
  const second = {id: id(2), token_number: 2, slot};
  const row = body => ({kind:"reads",route:"staff_queue",status:200,expected:200,tenant:"tenant-a",body});
  const expected = catalogExpectations([{tenant:"tenant-a",slots:[slot]}], [], "serial-by-route");
  const invalid = [
    row([first, {...second,id:first.id}]),
    row([first, {...second,token_number:first.token_number}]),
    row([{...first,slot:{...slot,id:"unseeded"}}]),
    row([{...first,token_number:0}]),
    row([{...first,id:"missing-booking-id"}]),
  ];
  const {unexpected, invalidReads} = classifyResults([row([]), row([first,second]), ...invalid], expected);
  assert.deepEqual(unexpected, invalid);
  assert.deepEqual(invalidReads, invalid);
});

test("catalog integrity distinguishes missing quiet slots and legitimately exhausted burst slots", () => {
  const tenants = [
    {tenant:"a", slots:[{id:"a-booked"},{id:"a-free"}]},
    {tenant:"b", slots:[{id:"b-booked"}]},
  ];
  const bookingJobs = [
    {kind:"bookings",tenant:"a",slotId:"a-booked"},
    {kind:"bookings",tenant:"b",slotId:"b-booked"},
  ];
  const row = (tenant, ids) => ({kind:"reads",route:"catalog",status:200,expected:200,tenant,
    body:ids.map(id=>({id,tenant_id:tenant}))});
  const good = [row("a",["a-free"]),row("a",["a-booked","a-free"]),row("b",[])];
  const bad = [row("a",[]),row("a",["a-booked"]),row("a",["a-free","a-free"]),
    row("a",["a-free","unseeded"]),row("b",["a-free"])];
  const burst=catalogExpectations(tenants,bookingJobs,"burst");
  assert.deepEqual(classifyResults([...good,...bad],burst).invalidReads,bad);
  const serial=catalogExpectations(tenants,bookingJobs,"serial-by-route");
  assert.deepEqual(classifyResults(good,serial).invalidReads,[good[0],good[2]]);
});

test("records separate client header and body timing only where observed", async () => {
  const clock = (...times) => () => times.shift();
  const completed = await measureResponse(async () => ({status: 200, json: async () => []}),
    clock(10, 47, 51));
  const unparsed = await measureResponse(async () => ({
    status: 200, json: async () => { throw new Error("fixture parse failure"); },
  }), clock(10, 30, 43));
  const timeout = await measureResponse(async () => { throw new Error("fixture timeout"); }, clock(20, 75));

  assert.deepEqual(completed, {status: 200, body: [], ms: 41, headers_ms: 37, body_json_ms: 4});
  assert.deepEqual(unparsed, {status: 200, body: null, ms: 33, headers_ms: 20, body_json_ms: null});
  assert.deepEqual(timeout, {status: 0, body: null, ms: 55, headers_ms: null, body_json_ms: null});
  const rows = [completed, unparsed, timeout];
  assert.deepEqual(phaseStats(rows, "headers_ms"), {count: 2, p50_ms: 20, p95_ms: 37});
  assert.deepEqual(phaseStats(rows, "body_json_ms"), {count: 1, p50_ms: 4, p95_ms: 4});
  assert.deepEqual(phaseStats([timeout], "body_json_ms"), {count: 0, p50_ms: null, p95_ms: null});
});

test("duplicate booking IDs are separate from per-business duplicate tokens", () => {
  const first = booking(receipt());
  const second = {...booking(receipt({token_number: 2,
    slot: {id: "another-slot", tenant_id: "expected-tenant"}})), slotId: "another-slot"};
  const third = {...booking(receipt({id: id(2),
    slot: {id: "other-business-slot", tenant_id: "other-business"}})),
    tenant: "other-business", slotId: "other-business-slot"};
  const fourth = {...booking(receipt({id: id(3),
    slot: {id: "third-slot", tenant_id: "expected-tenant"}})), slotId: "third-slot"};
  const {bookings, unexpected} = classifyResults([first, second, third, fourth]);
  assert.deepEqual(unexpected, []);
  assert.deepEqual(bookingIntegrity([first, third]), {duplicate_booking_ids: 0, duplicate_tokens: 0});
  assert.deepEqual(bookingIntegrity(bookings), {duplicate_booking_ids: 1, duplicate_tokens: 1});
  assert.deepEqual(bookingIntegrity([first, second]), {duplicate_booking_ids: 1, duplicate_tokens: 0});
});

test("only accepts distinct allowlisted finite decimal server durations", () => {
  assert.deepEqual(readServerTiming("cache;dur=8, wf_sql;dur=2.55, wf_app;dur=15, wf_admission;dur=0"), {
    wf_sql: 2.55, wf_app: 15, wf_admission: 0,
  });
  assert.deepEqual(readServerTiming("wf_db_acquire;dur=0.04, ignored;dur=33"), {wf_db_acquire: 0.04});
  assert.deepEqual(readServerTiming(null), {});
  for (const malformed of [
    "wf_sql", "wf_sql;dur=-1", "wf_sql;dur=1e3", "wf_sql;dur=NaN", 'wf_sql;dur="4"',
    "wf_sql;dur=4;desc=private", "wf_sql;duration=3", "wf_sql;dur=2,wf_sql;dur=2",
    "wf_sql;dur=" + "9".repeat(310),
  ]) assert.deepEqual(readServerTiming(malformed), {wf_sql: null});
});

test("server phases count missing, invalid, measured zero and percentiles independently", () => {
  const rows = [
    {server_timing: readServerTiming("wf_admission;dur=0, wf_app;dur=12.3, wf_sql;dur=oops")},
    {server_timing: readServerTiming("wf_admission;dur=3.1, wf_sql;dur=0.98")},
    {server_timing: readServerTiming("wf_app;dur=14.5, wf_db_acquire;dur=1, wf_db_acquire;dur=2")},
    {server_timing: readServerTiming("wf_sql;dur=0")},
    {},
  ];
  assert.deepEqual(serverPhaseStats(rows), {
    wf_admission: {count: 2, p50_ms: 0, p95_ms: 3.1, invalid_count: 0, missing_count: 3},
    wf_app: {count: 2, p50_ms: 12.3, p95_ms: 14.5, invalid_count: 0, missing_count: 3},
    wf_db_acquire: {count: 0, p50_ms: null, p95_ms: null, invalid_count: 1, missing_count: 4},
    wf_sql: {count: 2, p50_ms: 0, p95_ms: 1, invalid_count: 1, missing_count: 2},
  });
  assert.deepEqual(serverPhaseStats([{}]).wf_sql, {
    count: 0, p50_ms: null, p95_ms: null, invalid_count: 0, missing_count: 1,
  });
});

test("only opted-in HTTP responses read server timing, even when their body cannot be parsed", async () => {
  let reads = 0;
  const response = async () => ({
    status: 503,
    headers: {get: name => {
      assert.equal(name, "server-timing");
      reads++;
      return "wf_admission;dur=0.7";
    }},
    json: async () => { throw new Error("synthetic partial read"); },
  });
  const off = await measureResponse(response);
  assert.equal(reads, 0);
  assert.equal(Object.hasOwn(off, "server_timing"), false);
  const on = await measureResponse(response, undefined, {serverTiming: true});
  assert.equal(reads, 1);
  assert.equal(on.body_json_ms, null);
  assert.deepEqual(on.server_timing, {wf_admission: 0.7});
  const noHeaders = await measureResponse(async () => ({status: 200, json: async () => []}),
    undefined, {serverTiming: true});
  assert.deepEqual(noHeaders.server_timing, {});
  const noResponse = await measureResponse(async () => { throw new Error("transport failed"); },
    undefined, {serverTiming: true});
  assert.equal(noResponse.status, 0);
  assert.equal(Object.hasOwn(noResponse, "server_timing"), false);
});

function timedTenants() {
  return ["tenant-a","tenant-b"].map(tenant => ({
    tenant, staff: {fixture:"staff"}, customers: [{fixture:"customer"}],
    slots: Array.from({length:10},(_,i)=>({id:tenant+"-slot-"+i})),
  }));
}

test("serial profile keeps the full workload in deterministic route order with exactly one in flight", async () => {
  const tenants = timedTenants();
  let active=0, maximum=0, booked=0;
  const started=[];
  const jobs = timedJobs(tenants,async (path,method="GET",headers={},body) => {
    active++;
    maximum=Math.max(active,maximum);
    started.push([path,method,headers.fixture,body?.slot_id]);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    if(method==="POST") {
      const slot=body.slot_id;
      const tenant=tenants.find(value=>value.slots.some(row=>row.id===slot)).tenant;
      return {status:201, body:{...receipt({id:id(++booked),token_number:booked}),
        slot:{id:slot,tenant_id:tenant}}};
    }
    return {status:200, body:[]};
  });
  const rows=await runTimedJobs(jobs,benchmarkProfile("serial-by-route"));
  assert.equal(maximum,1);
  assert.equal(rows.length,100);
  assert.deepEqual(started.map(([path])=>path.split("?")[0]),[
    ...Array(60).fill("/schedule/catalog"),...Array(20).fill("/schedule/queue"),...Array(20).fill("/schedule/bookings"),
  ]);
  assert.deepEqual(rows.slice(0,60).map(row=>row.tenant),[
    ...Array(30).fill("tenant-a"),...Array(30).fill("tenant-b"),
  ]);
  assert.deepEqual(started.slice(-20).map(([,,actor,slot])=>[actor,slot]),
    tenants.flatMap(tenant=>tenant.slots.map(slot=>["customer",slot.id])));
  const result=classifyResults(rows);
  assert.equal(result.bookings.length,20);
  assert.deepEqual(result.unexpected,[]);
  assert.deepEqual(bookingIntegrity(result.bookings),{duplicate_booking_ids:0,duplicate_tokens:0});
});

test("legacy burst still starts the entire workload in original interleaved order", async () => {
  assert.equal(benchmarkProfile(undefined),"burst");
  assert.equal(benchmarkProfile("burst"),"burst");
  const started=[];
  let release;
  const pending = new Promise(resolve=>{release=resolve;});
  const jobs=timedJobs(timedTenants(),async path=>{
    started.push(path.split("?")[0]);
    await pending;
    return {status:200,body:[]};
  });
  const task=runTimedJobs(jobs);
  try {
    assert.deepEqual(started,Array.from({length:2},()=>[
      ...Array(30).fill("/schedule/catalog"),...Array(10).fill("/schedule/queue"),...Array(10).fill("/schedule/bookings"),
    ]).flat());
  } finally { release(); }
  assert.equal((await task).length,100);
});

test("unknown or empty profile stops before any timed action", async () => {
  for(const bad of ["", "serial", "unknown", "BURST", "serial-by-route "]) {
    assert.throws(()=>benchmarkProfile(bad),/timed workload not started/);
    await assert.rejects(runTimedJobs([{run(){assert.fail("timed job should not start");}}],bad),/timed workload not started/);
  }
});

test("booking-only timings preserve independent coverage and meaningful zero", () => {
  const header = "wf_admission;dur=4, wf_booking_tenant_acquire;dur=0, wf_booking_locked_commit;dur=2.5";
  assert.deepEqual(readServerTiming(header), {wf_admission:4});
  const rows = [
    {server_timing:readServerTiming(header,{booking:true})},
    {server_timing:readServerTiming("wf_booking_tenant_acquire;dur=1, wf_booking_tenant_acquire;dur=3",{booking:true})},
    {server_timing:readServerTiming("wf_booking_locked_commit;dur=bad",{booking:true})},
    {},
  ];
  const result=serverPhaseStats(rows,{booking:true});
  assert.deepEqual(result.wf_booking_tenant_acquire,{count:1,p50_ms:0,p95_ms:0,invalid_count:1,missing_count:2});
  assert.deepEqual(result.wf_booking_locked_commit,{count:1,p50_ms:2.5,p95_ms:2.5,invalid_count:1,missing_count:2});
  assert.deepEqual(result.wf_admission,{count:1,p50_ms:4,p95_ms:4,invalid_count:0,missing_count:3});
  assert.ok(!Object.hasOwn(serverPhaseStats(rows),"wf_booking_locked_commit"));
});

test("unattributed time to headers uses matching complete attempts, not separate percentiles", () => {
  const timing = (wf_admission, wf_app) => ({wf_admission, wf_app, wf_sql: 999, wf_db_acquire: 400,
    wf_booking_tenant_acquire: 300, wf_booking_locked_commit: 100});
  const rows = [
    {headers_ms: 100, server_timing: timing(60, 35)}, // 5 ms, despite large nested/overlapping timings.
    {headers_ms: 80, server_timing: timing(10, 20)},  // 50 ms.
    {headers_ms: 60, server_timing: timing(40, 20)},  // Measured zero.
    {headers_ms: 23, server_timing: timing(20, 3.001)}, // Invalid, never rounded into observed zero.
    {headers_ms: 50, server_timing: {wf_admission: 7}}, // A rejected request has no app interval.
    {headers_ms: 50, server_timing: timing(null, 3)}, // Invalid header member.
    {headers_ms: null}, // Missing client header boundary.
    {headers_ms: 50, server_timing: timing(-1, 3)},
    {headers_ms: 50, server_timing: timing(Number.MAX_VALUE, Number.MAX_VALUE)},
  ];
  assert.deepEqual(unattributedHeaderStats(rows), {
    count: 3, p50_ms: 5, p95_ms: 50, missing_count: 2, invalid_count: 4,
  });
  assert.deepEqual(unattributedHeaderStats(rows.slice(3)), {
    count: 0, p50_ms: null, p95_ms: null, missing_count: 2, invalid_count: 4,
  });
});

test("CLI with in-memory fixture responses reports new phases only under bookings", async () => {
  const {spawnSync}=await import("node:child_process");
  const {fileURLToPath}=await import("node:url");
  const preload=`
    const slots=[];
    let tenant=0, booked=0;
    const headers={"server-timing":"wf_admission;dur=1, wf_booking_tenant_acquire;dur=0, wf_booking_locked_commit;dur=2.5"};
    globalThis.fetch=async (raw, options)=>{
      const url=new URL(raw);
      const path=url.pathname.replace("/api/v1","");
      const respond=(body,status=200,extra=headers)=>Response.json(body,{status,headers:extra});
      switch(path){
        case "/auth/register": return respond({challenge_id:"fixture"},202);
        case "/auth/verify-otp": return respond({access_token:"fixture"});
        case "/tenants": return respond({id:"tenant-"+(++tenant)},201);
        case "/services":
        case "/schedule/professionals": return respond({id:"fixture"},201);
        case "/schedule/slots": {
          const slot={id:"slot-"+slots.length,tenant_id:options.headers["X-Tenant-ID"]};
          slots.push(slot); return respond(slot,201);
        }
        case "/schedule/catalog":
          return respond(url.searchParams.has("one_per_business")?[slots[0],slots[10]]:[]);
        case "/schedule/queue": return respond([]);
        case "/schedule/bookings": {
          const slot=slots.find(row=>row.id===JSON.parse(options.body).slot_id);
          const current=++booked;
          const id="00000000-0000-4000-8000-"+String(current).padStart(12,"0");
          return respond({id,slot,status:"confirmed",token_number:current},201,
            current===1?{"server-timing":"wf_admission;dur=1, wf_booking_locked_commit;dur=oops"}:headers);
        }
        default: throw new Error("Unstubbed fixture route.");
      }
    };`;
  const script=fileURLToPath(new URL("./measure-local-phase1.mjs",import.meta.url));
  const execute=timing=>{
    const child=spawnSync(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),script],
      {encoding:"utf8",env:{...process.env,WINTERFELL_BENCH_PROFILE:"burst",WINTERFELL_BENCH_DISPOSABLE_TEST:"yes",
        SMARTQUEUE_MOCK_OTP_CODE:"123456",WINTERFELL_BENCH_SERVER_TIMING:timing}});
    assert.equal(child.status,0,child.stderr);
    return JSON.parse(child.stdout);
  };
  const report=execute("yes");
  assert.equal(report.bookings.confirmed,20);
  assert.equal(report.unexpected_errors,0);
  assert.equal(report.reads.catalog.server_phases.wf_admission.count,60);
  assert.equal(report.reads.staff_queue.server_phases.wf_admission.count,20);
  for(const phases of [report.reads.catalog.server_phases,report.reads.staff_queue.server_phases]){
    assert.ok(!Object.hasOwn(phases,"wf_booking_tenant_acquire"));
    assert.ok(!Object.hasOwn(phases,"wf_booking_locked_commit"));
  }
  assert.deepEqual(report.bookings.server_phases.wf_booking_tenant_acquire,
    {count:19,p50_ms:0,p95_ms:0,invalid_count:0,missing_count:1});
  assert.deepEqual(report.bookings.server_phases.wf_booking_locked_commit,
    {count:19,p50_ms:2.5,p95_ms:2.5,invalid_count:1,missing_count:0});
  const residual=report.bookings.client_phases.unattributed_to_headers;
  assert.equal(residual.count+residual.missing_count+residual.invalid_count,20);
  assert.ok(residual.missing_count>=1);
  const offlineTiming=execute("no").bookings;
  assert.ok(!Object.hasOwn(offlineTiming,"server_phases"));
  assert.ok(!Object.hasOwn(offlineTiming.client_phases,"unattributed_to_headers"));
});

// Run the real script entry point with fetch replaced before user code starts.
// No fallback to the native implementation, listening server or database.
function installLayoutCliFetch() {
  const calls=[], timed=[], tenants=[], slots=new Map(), actors=[];
  let warm=false, pending=0, maxPending=0, fixtureTime=0, attemptedBookings=0;
  const mixedOutcome=process.env.CLI_FIXTURE_MIXED_OUTCOME==="yes";
  if(mixedOutcome)Object.defineProperty(performance,"now",{value:()=>fixtureTime});
  const counters={};
  process.on("exit",()=>console.error("CLI_FIXTURE "+JSON.stringify({calls,timed,maxPending,tenants,actors,slots:[...slots.values()]})));
  globalThis.fetch=async (raw,options)=>{
    const url=new URL(raw);
    if(url.origin!=="http://127.0.0.1:8190"||!url.pathname.startsWith("/api/v1/"))
      throw new Error("Unexpected fixture URL");
    const path=url.pathname.slice("/api/v1".length);
    const {method,headers}=options;
    const request=options.body ? JSON.parse(options.body):{};
    const reply=(status,body,serverTiming)=>({status,
      headers:{get:name=>name==="server-timing"?serverTiming:undefined},
      json:async()=>{if(mixedOutcome)fixtureTime++;return body;},
    });
    calls.push(path);
    if(path==="/auth/register"){
      counters.actor=(counters.actor??0)+1;
      return reply(202,{challenge_id:String(counters.actor)});
    }
    if(path==="/auth/verify-otp"){
      const actor="Bearer synthetic-"+request.challenge_id;
      actors.push(actor);
      return reply(200,{access_token:actor.slice(7)});
    }
    if(path==="/tenants"){
      const tenant="tenant-"+(tenants.length+1);
      tenants.push({tenant,owner:headers.Authorization});
      return reply(201,{id:tenant});
    }
    const scoped=headers["X-Tenant-ID"];
    if(path==="/services"||path==="/schedule/professionals")return reply(201,{id:path+":"+scoped});
    if(path==="/schedule/slots"){
      const id=scoped+"-slot-"+[...slots.values()].filter(slot=>slot.tenant_id===scoped).length;
      const slot={id,tenant_id:scoped,starts_at:request.starts_at};
      slots.set(id,slot);
      return reply(201,slot);
    }
    if(path==="/schedule/catalog"&&url.searchParams.get("one_per_business")==="true"&&!warm){
      warm=true;
      const sample=tenants.map(({tenant})=>slots.get(tenant+"-slot-0"));
      if(process.env.CLI_FIXTURE_BAD_WARMUP==="unavailable")return reply(503,{code:"SYNTHETIC_UNAVAILABLE"});
      if(process.env.CLI_FIXTURE_BAD_WARMUP==="duplicate_business")return reply(200,[sample[0],sample[0]]);
      return reply(200,sample);
    }
    if(!warm)throw new Error("Timed request before fixture warmup");
    const index=timed.length;
    timed.push({path,method,query:url.search,tenant:scoped??url.searchParams.get("tenant_id"),
      actor:headers.Authorization,slot:request.slot_id,key:headers["Idempotency-Key"]});
    pending++;
    maxPending=Math.max(maxPending,pending);
    // Yield so the test can distinguish full burst from serialized sends.
    await new Promise(resolve=>setImmediate(resolve));
    pending--;
    if(path==="/schedule/catalog"){
      const tenant=url.searchParams.get("tenant_id");
      const own=[...slots.values()].filter(slot=>slot.tenant_id===tenant);
      const missing=process.env.CLI_FIXTURE_MISSING_CATALOG==="yes" && tenant==="tenant-2";
      return reply(200,missing?own.slice(0,-1):own);
    }
    if(path==="/schedule/queue"){
      const item={id:"00000000-0000-4000-8000-000000000001",token_number:1,slot:slots.get(scoped+"-slot-0")};
      if(process.env.CLI_FIXTURE_DUPLICATE_QUEUE==="yes"&&index===30)return reply(200,[item,item]);
      return reply(200,index%2?[item]:[]);
    }
    if(path==="/schedule/bookings"){
      if(mixedOutcome){
        attemptedBookings++;
        if(attemptedBookings===1){
          fixtureTime+=50;
          return reply(503,{code:"SERVER_BUSY"},"wf_admission;dur=45");
        }
        if(attemptedBookings===2){
          fixtureTime+=80;
          throw new Error("Synthetic transport closed before headers");
        }
        fixtureTime+=2;
      }
      const slot=slots.get(request.slot_id);
      const token=(counters[slot.tenant_id]??0)+1;
      counters[slot.tenant_id]=token;
      return reply(201,{
        id:"00000000-0000-4000-8000-"+String(index+1).padStart(12,"0"),
        status:"confirmed",token_number:token,
        slot:process.env.CLI_FIXTURE_CROSS_TENANT==="yes"&&token===1&&slot.tenant_id==="tenant-1"
          ? {...slot,tenant_id:"tenant-2"} : slot,
      },mixedOutcome?"wf_admission;dur=1, wf_app;dur=1":undefined);
    }
    throw new Error("Unexpected fixture route");
  };
}

function runLayoutCli({
  layout,profile,crossTenant,missingCatalog,mixedOutcome,serverTiming,badWarmup,duplicateQueue,disposable="yes",mockOtp="123456",
}={}) {
  const env={...process.env,WINTERFELL_BENCH_DISPOSABLE_TEST:disposable,SMARTQUEUE_MOCK_OTP_CODE:mockOtp};
  for(const [key,value] of Object.entries({
    WINTERFELL_BENCH_PROFILE:profile, WINTERFELL_BENCH_TENANT_LAYOUT:layout, CLI_FIXTURE_CROSS_TENANT:crossTenant,
    CLI_FIXTURE_MISSING_CATALOG:missingCatalog, CLI_FIXTURE_MIXED_OUTCOME:mixedOutcome,
    WINTERFELL_BENCH_SERVER_TIMING:serverTiming, CLI_FIXTURE_BAD_WARMUP:badWarmup,
    CLI_FIXTURE_DUPLICATE_QUEUE:duplicateQueue,
  })){
    if(value===undefined)delete env[key];
    else env[key]=value;
  }
  const hook="data:text/javascript,"+encodeURIComponent(
    "import {performance} from 'node:perf_hooks';("+installLayoutCliFetch.toString()+")()");
  const entry=fileURLToPath(new URL("./measure-local-phase1.mjs",import.meta.url));
  const {stdout,stderr,status,error}=spawnSync(process.execPath,["--import",hook,entry],{env,encoding:"utf8",timeout:6000});
  assert.ifError(error);
  const trace=stderr.split("\n").find(line=>line.startsWith("CLI_FIXTURE "));
  assert.ok(trace,stderr);
  return {status,stderr,report:stdout.trim()?JSON.parse(stdout):undefined,trace:JSON.parse(trace.slice(12))};
}

for(const [layout,firstCount,secondCount] of [
  ["spread",10,10],["concentrated-first",20,0],["concentrated-second",0,20],
]){
  test(`CLI isolates receipt mapping for ${layout} without changing submission order or the read mix`,()=>{
    const {status,stderr,trace,report}=runLayoutCli({layout,profile:"burst"});
    assert.equal(status,0,stderr);
    assert.equal(report.profile,"burst");
    assert.equal(report.tenant_layout,layout);
    assert.deepEqual(report.booking_attempts_by_tenant,{first:firstCount,second:secondCount});
    assert.equal(trace.maxPending,100);
    assert.equal(trace.actors.length,20);
    assert.equal(new Set(trace.actors).size,20);
    assert.deepEqual(trace.tenants.map(row=>row.owner),[trace.actors[0],trace.actors[10]]);
    const slotTimes=tenant=>trace.slots.filter(slot=>slot.tenant_id===tenant).map(slot=>slot.starts_at);
    assert.equal(slotTimes("tenant-1").length,20);
    assert.equal(new Set(slotTimes("tenant-1")).size,20);
    assert.deepEqual(slotTimes("tenant-1"),slotTimes("tenant-2"));
    assert.equal(trace.timed.length,100);
    for(const [i,{tenant,owner}] of trace.tenants.entries()){
      const rows=trace.timed.slice(i*50,(i+1)*50);
      assert.deepEqual(rows.slice(0,30),Array(30).fill({
        path:"/schedule/catalog",method:"GET",tenant,query:`?tenant_id=${tenant}&limit=20`,
      }));
      assert.deepEqual(rows.slice(30,40),Array(10).fill({
        path:"/schedule/queue",method:"GET",tenant,actor:owner,query:"",
      }));
      assert.ok(rows.slice(40).every(row=>row.path==="/schedule/bookings"&&row.method==="POST"));
    }
    const bookingRows=trace.timed.filter(row=>row.path==="/schedule/bookings");
    assert.deepEqual(bookingRows.map(row=>row.actor),trace.actors);
    assert.ok(bookingRows.every(row=>row.tenant===null));
    assert.equal(new Set(bookingRows.map(row=>row.key)).size,20);
    assert.ok(bookingRows.every(row=>typeof row.key==="string"&&row.key.length>0));
    assert.deepEqual(bookingRows.map(row=>row.slot),[
      ...Array.from({length:firstCount},(_,i)=>"tenant-1-slot-"+i),
      ...Array.from({length:secondCount},(_,i)=>"tenant-2-slot-"+(i+firstCount)),
    ]);
    assert.equal(report.reads.catalog.count,60);
    assert.equal(report.reads.staff_queue.count,20);
    assert.deepEqual(report.read_response_rows,{
      catalog:{count:60,min:20,max:20,total:1200},
      staff_queue:{count:20,min:0,max:1,total:10},
    });
    assert.equal(report.bookings.count,20);
    assert.equal(report.bookings.confirmed,20);
    assert.equal(report.bookings.invalid_receipts,0);
    assert.equal(report.bookings.duplicate_booking_ids,0);
    assert.equal(report.bookings.duplicate_tokens,0);
    assert.equal(report.unexpected_errors,0);
    assert.deepEqual(report.comparison_evidence,{
      usable_for_matched_local_comparison:true,reasons:[],production_slo_evidence:false,
    });
  });
}

test("CLI retains the legacy default fixture sizes, report shape and 100-request burst",()=>{
  const {status,stderr,trace,report}=runLayoutCli();
  assert.equal(status,0,stderr);
  for(const key of ["tenant_layout","booking_attempts_by_tenant","read_response_rows","profile","concurrency"])
    assert.equal(Object.hasOwn(report,key),false);
  assert.equal(trace.actors.length,10);
  assert.equal(trace.slots.length,20);
  assert.equal(trace.maxPending,100);
  assert.equal(report.bookings.confirmed,20);
});

test("CLI refuses unknown/empty layout and serial plus explicit layout before the first request",()=>{
  for(const input of [{layout:"unknown"},{layout:""},{layout:"spread",profile:"serial-by-route"}]){
    const {status,stderr,trace,report}=runLayoutCli(input);
    assert.equal(status,1);
    assert.match(stderr,/WINTERFELL_BENCH_TENANT_LAYOUT/);
    assert.equal(report,undefined);
    assert.deepEqual(trace.calls,[]);
  }
});

test("CLI rejects a mismatched tenant receipt instead of counting it as a booking",()=>{
  const {status,report}=runLayoutCli({layout:"concentrated-first",crossTenant:"yes"});
  assert.equal(status,1);
  assert.equal(report.bookings.count,20);
  assert.equal(report.bookings.confirmed,19);
  assert.equal(report.bookings.invalid_receipts,1);
  assert.equal(report.unexpected_errors,1);
});

test("CLI does not accept omitted untouched inventory as a faster successful run",()=>{
  const {status,report}=runLayoutCli({layout:"concentrated-first",missingCatalog:"yes"});
  assert.equal(status,1);
  assert.equal(report.bookings.confirmed,20);
  assert.equal(report.reads.count,80);
  assert.equal(report.reads.catalog.count,60);
  assert.equal(report.reads.invalid_responses,30);
  assert.equal(report.unexpected_errors,30);
});

test("CLI keeps failed attempts in end-to-end p95 without inventing phase coverage",()=>{
  // Serial synthetic transport advances a deterministic clock; these numbers
  // verify reporting only and are not a measured workload.
  const {status,report,trace}=runLayoutCli({profile:"serial-by-route",mixedOutcome:"yes",serverTiming:"yes"});
  assert.equal(status,1);
  assert.equal(trace.timed.length,100);
  assert.equal(report.unexpected_errors,2);
  assert.deepEqual(report.unexpected_statuses,[503,0]);
  assert.equal(report.unexpected_error_pct,2);
  assert.equal(report.bookings.count,20);
  assert.equal(report.bookings.confirmed,18);
  assert.equal(report.bookings.invalid_receipts,0);
  assert.equal(report.bookings.p50_ms,3);
  assert.equal(report.bookings.p95_ms,51); // Nearest-rank p95 includes overload, not only confirmed rows.
  assert.deepEqual(report.bookings.paired_admission,{
    paired:18,missing:2,invalid:0,admission_longer:0,application_longer:0,equal:18,
    admission_majority_of_header_time:0,
  });
  const tail=report.bookings.slow_attempts;
  assert.equal(tail.attempts,1);
  assert.equal(tail.unexpected_statuses,1);
  assert.equal(tail.headers.count,0);
  assert.equal(tail.same_attempt_server_phases.wf_app.missing_count,1);
  const {client_phases:client,server_phases:server}=report.bookings;
  assert.deepEqual(client.headers,{count:19,p50_ms:2,p95_ms:50});
  assert.deepEqual(client.body_json,{count:19,p50_ms:1,p95_ms:1});
  assert.deepEqual(client.unattributed_to_headers,
    {count:18,p50_ms:0,p95_ms:0,missing_count:2,invalid_count:0});
  assert.deepEqual(server.wf_admission,{count:19,p50_ms:1,p95_ms:45,missing_count:1,invalid_count:0});
  assert.deepEqual(server.wf_app,{count:18,p50_ms:1,p95_ms:1,missing_count:2,invalid_count:0});
  assert.deepEqual(server.wf_booking_locked_commit,{count:0,p50_ms:null,p95_ms:null,missing_count:20,invalid_count:0});
});

test("CLI stops before seed requests without explicit disposable opt-in and configured synthetic OTP",()=>{
  for(const [overrides,expected] of [
    [{disposable:"no"},/Run only against the dedicated disposable WINTERFELL API launcher/],
    [{mockOtp:"not-a-synthetic-code"},/Synthetic OTP not configured/],
  ]){
    const {status,stderr,report,trace}=runLayoutCli(overrides);
    assert.equal(status,1);
    assert.match(stderr,expected);
    assert.equal(report,undefined);
    assert.deepEqual(trace.calls,[]);
    assert.deepEqual(trace.timed,[]);
    assert.doesNotMatch(stderr,/not-a-synthetic-code/);
  }
});

for(const [badWarmup,expected] of [
  ["unavailable",/Catalog warm-up failed \(HTTP status 503\)/],
  ["duplicate_business",/Catalog warm-up did not match the disposable fixtures/],
]){
  test(`CLI rejects ${badWarmup} warm-up before reporting or starting timed jobs`,()=>{
    const {status,stderr,report,trace}=runLayoutCli({layout:"spread",profile:"burst",serverTiming:"yes",badWarmup});
    assert.equal(status,1);
    assert.match(stderr,expected);
    assert.match(stderr,/timed workload not started/);
    assert.equal(report,undefined);
    assert.equal(trace.slots.length,40);
    assert.equal(trace.calls.at(-1),"/schedule/catalog");
    assert.equal(trace.calls.filter(path=>path==="/schedule/catalog").length,1);
    assert.ok(!trace.calls.includes("/schedule/queue") && !trace.calls.includes("/schedule/bookings"));
    assert.deepEqual(trace.timed,[]);
    assert.equal(trace.maxPending,0);
  });
}

test("local comparison requires a full planned cohort and nonduplicated confirmations",()=>{
  const catalog = Array.from({length:60},()=>({route:"catalog",kind:"reads"}));
  const queue = Array.from({length:20},()=>({route:"staff_queue",kind:"reads"}));
  const bookings = Array.from({length:20},()=>({kind:"bookings"}));
  const rows = [...catalog,...queue,...bookings];
  const integrity = {duplicate_booking_ids:0,duplicate_tokens:0};
  assert.deepEqual(comparisonEvidence(rows,{unexpected:[],bookings},integrity),{
    usable_for_matched_local_comparison:true,reasons:[],production_slo_evidence:false,
  });
  const wrongMix = [...rows.slice(1),queue[0]];
  assert.deepEqual(comparisonEvidence(wrongMix,{unexpected:[queue[0]],bookings:bookings.slice(1)},
    {...integrity,duplicate_tokens:1}),{
    usable_for_matched_local_comparison:false,
    reasons:["unexpected_workload_mix","request_or_response_failure","incomplete_booking_confirmations","duplicate_booking_receipts"],
    production_slo_evidence:false,
  });
});

test("CLI does not count a duplicate staff-board receipt as a successful read",()=>{
  const {status,report,trace}=runLayoutCli({layout:"spread",profile:"burst",duplicateQueue:"yes"});
  assert.equal(status,1);
  assert.equal(trace.timed.length,100);
  assert.equal(report.reads.staff_queue.count,20);
  assert.equal(report.reads.invalid_responses,1);
  assert.deepEqual(report.read_response_rows.staff_queue,{count:19,min:0,max:1,total:10});
  assert.equal(report.bookings.confirmed,20);
  assert.equal(report.unexpected_errors,1);
  assert.deepEqual(report.comparison_evidence,{
    usable_for_matched_local_comparison:false,reasons:["request_or_response_failure"],production_slo_evidence:false,
  });
  assert.deepEqual(report.unexpected_statuses,[200]);
});

test("slow-attempt diagnostics pair phases with actual slow attempts, including failures and ties",()=>{
  const typical = Array.from({length:18},()=>({ms:10,headers_ms:9,status:201,expected:201,
    server_timing:{wf_admission:8,wf_app:1,wf_booking_locked_commit:1}}));
  const failed={ms:100,status:0,expected:201,headers_ms:null};
  const slow={ms:100,status:201,expected:201,headers_ms:95,
    server_timing:{wf_admission:5,wf_app:90,wf_booking_locked_commit:80}};
  const result=slowAttemptDiagnostics([...typical,failed,slow],{booking:true});
  assert.equal(result.attempts,2);
  assert.equal(result.unexpected_statuses,1);
  assert.deepEqual(result.end_to_end,{count:2,p50_ms:100,p95_ms:100});
  assert.deepEqual(result.headers,{count:1,p50_ms:95,p95_ms:95});
  assert.deepEqual(result.same_attempt_server_phases.wf_admission,
    {count:1,p50_ms:5,p95_ms:5,invalid_count:0,missing_count:1});
  assert.equal(result.same_attempt_server_phases.wf_booking_locked_commit.p95_ms,80);
  const empty=slowAttemptDiagnostics([]);
  assert.equal(empty.attempts,0);
  assert.equal(empty.end_to_end.p95_ms,null);
});

test("paired whole-cohort counts separate admission, app and unobserved attempts",()=>{
  const measured = (headers_ms,wf_admission,wf_app)=>({headers_ms,server_timing:{wf_admission,wf_app}});
  assert.deepEqual(pairedAdmissionStats([
    measured(100,80,15),measured(100,30,10),measured(100,15,80),measured(100,40,40),
    measured(10,8,5),measured(100,null,5),measured(100,75,undefined),{headers_ms:null},
  ]),{paired:4,missing:2,invalid:2,admission_longer:2,application_longer:1,equal:1,
    admission_majority_of_header_time:1});
});
