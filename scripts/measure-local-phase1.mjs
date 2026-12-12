import {performance} from "node:perf_hooks";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

const base = "http://127.0.0.1:8190/api/v1";
async function request(path, method = "GET", headers = {}, payload) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, {
      method, headers: { ...headers, ...(payload === undefined ? {} : {"Content-Type": "application/json"}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(15000), redirect: "error",
    });
    const body = await res.json().catch(() => null);
    return {status:res.status, body, ms:performance.now()-started};
  } catch {
    return {status:0, ms:performance.now()-started, body:null};
  }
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
async function tenantFixture(start, mockOtp) {
  const owner = await actor(mockOtp);
  const tenant = await fixture("/tenants","POST",owner,{
    name:"Synthetic workload studio",slug:"wf-"+randomUUID(),category:"salon",timezone:"Asia/Kolkata"
  },201);
  const staff = {...owner,"X-Tenant-ID":tenant.id};
  const service = await fixture("/services","POST",staff,{name:"Benchmark appointment",duration_min:15,capacity:1},201);
  const pro = await fixture("/schedule/professionals","POST",staff,{name:"Synthetic specialist",specialty:"Benchmark"},201);
  const customers = [];
  for (let n = 0; n < 4; n++) customers.push(await actor(mockOtp));
  const slots = [];
  for (let n = 0; n < 10; n++) {
    slots.push(await fixture("/schedule/slots","POST",staff,{
      service_id:service.id,professional_id:pro.id, starts_at:new Date(start + n*20*60000).toISOString(),
      allocation:"appointment",published:true,buffer_min:0,
    },201));
  }
  return {tenant:tenant.id,staff,customers,slots};
}
function percentile(data,p) {
  const ms = data.map(result=>result.ms).sort((a,b)=>a-b);
  return Math.round(ms[Math.max(0,Math.ceil(ms.length*p)-1)]*10)/10;
}
// Keep all attempts in latency statistics, but only count matching receipts
// as confirmed. A missing or wrong receipt is not proof the write did not commit.
export function classifyResults(rows) {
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
      // An empty list can be valid while the synthetic slots are being booked.
      const scoped = Array.isArray(entries) && entries.every(entry => {
        const slot = row.route === "catalog" ? entry : entry?.slot;
        return typeof slot?.id === "string" && slot.id.length > 0 && slot.tenant_id === row.tenant;
      });
      if (!scoped) {
        invalidReads.push(row);
        unexpected.push(row);
      }
      continue;
    }
    const receipt = row.body;
    if (receipt?.status !== "confirmed" || !receipt.slot || receipt.slot.id !== row.slotId ||
        receipt.slot.tenant_id !== row.tenant || !Number.isSafeInteger(receipt.token_number) || receipt.token_number < 1) {
      invalidReceipts.push(row);
      unexpected.push(row);
      continue;
    }
    bookings.push(row);
  }
  return {unexpected, bookings, invalidReceipts, invalidReads};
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

async function measure() {
  if (process.env.WINTERFELL_BENCH_DISPOSABLE_TEST !== "yes")
    throw new Error("Run only against the dedicated disposable WINTERFELL API launcher.");
  const mockOtp = process.env.SMARTQUEUE_MOCK_OTP_CODE;
  if (!/^\d{6}$/.test(mockOtp ?? "")) throw new Error("Synthetic OTP not configured.");

  const start = Date.now()+2*3600000;
  const tenants = [await tenantFixture(start, mockOtp),await tenantFixture(start, mockOtp)];
  checkCatalogWarmup(await request("/schedule/catalog?limit=20&one_per_business=true"), tenants);
  const jobs = [];
  for (const t of tenants) {
    for (let i=0;i<30;i++) jobs.push({kind:"reads",route:"catalog",tenant:t.tenant,expected:200,run:()=>request("/schedule/catalog?tenant_id="+t.tenant+"&limit=20")});
    for (let i=0;i<10;i++) jobs.push({kind:"reads",route:"staff_queue",tenant:t.tenant,expected:200,run:()=>request("/schedule/queue", "GET", t.staff)});
    for (let i=0;i<10;i++) {
      const headers={...t.customers[i%t.customers.length],"Idempotency-Key":randomUUID()};
      const slotId = t.slots[i].id;
      jobs.push({kind:"bookings",expected:201,tenant:t.tenant,slotId,
        run:()=>request("/schedule/bookings","POST",headers,{slot_id:slotId})});
    }
  }
  const began = performance.now();
  const rows=await Promise.all(jobs.map(async job=>({...job,...await job.run()})));
  const {unexpected, bookings, invalidReceipts, invalidReads} = classifyResults(rows);
  const rowsOf = kind => rows.filter(row=>row.kind===kind);
  const readStats = data => ({count:data.length,p50_ms:percentile(data,.5),p95_ms:percentile(data,.95)});
  const count = new Set(bookings.map(row=>row.tenant+":"+row.body.token_number)).size;
  console.log(JSON.stringify({
    environment:"loopback HTTP, disposable PostgreSQL, 2 synthetic tenants, 100 simultaneous requests",
    elapsed_ms:Math.round(performance.now()-began),unexpected_errors:unexpected.length,
    unexpected_statuses:unexpected.map(row=>row.status), unexpected_error_pct:unexpected.length/rows.length*100,
    reads:{...readStats(rowsOf("reads")),invalid_responses:invalidReads.length,catalog:readStats(rows.filter(row=>row.route==="catalog")),
      staff_queue:readStats(rows.filter(row=>row.route==="staff_queue"))},
    bookings:{count:rowsOf("bookings").length,confirmed:bookings.length,invalid_receipts:invalidReceipts.length,p50_ms:percentile(rowsOf("bookings"),.5),
      p95_ms:percentile(rowsOf("bookings"),.95),duplicate_tokens:bookings.length-count},
  }));
  if (unexpected.length || count !== bookings.length) process.exitCode=1;
}

if (import.meta.main) await measure();
