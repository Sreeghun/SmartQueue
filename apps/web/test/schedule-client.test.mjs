import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiFailure, request, riskFor } from '../../../packages/schedule-client/index.ts';

test('deadline risk respects buffered estimates', () => {
  const slot = { estimated_finish:'2026-01-01T13:55:00Z', upper_finish:'2026-01-01T14:10:00Z' };
  assert.equal(riskFor(slot,''),'none');
  assert.equal(riskFor(slot,'2026-01-01T13:50:00Z'),'at_risk');
  assert.equal(riskFor(slot,'2026-01-01T14:00:00Z'),'tight');
  assert.equal(riskFor(slot,'2026-01-01T14:15:00Z'),'on_track');
});
test('request forwards scoped credentials and idempotency key', async t => {
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'http://localhost:8000/api/v1/schedule/reception-bookings');
    assert.equal(options.headers.Authorization,'Bearer synthetic');
    assert.equal(options.headers['X-Tenant-ID'],'tenant-fixture');
    assert.equal(options.headers['Idempotency-Key'],'fixture-key');
    assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),{slot_id:'slot-fixture'});
    return Response.json({id:'booking-fixture'});
  });
  assert.deepEqual(await request('http://localhost:8000/','/schedule/reception-bookings',{
    method:'POST',token:'synthetic',tenant:'tenant-fixture',key:'fixture-key',body:{slot_id:'slot-fixture'}
  }),{id:'booking-fixture'});
});
test('request preserves structured conflict without fabricating availability', async t => {
  t.mock.method(globalThis,'fetch',async()=>Response.json({code:'SLOT_UNAVAILABLE',message:'Unavailable'},{status:409}));
  await assert.rejects(request('http://localhost:8000','/schedule/catalog'),e=>e instanceof ApiFailure&&e.code==='SLOT_UNAVAILABLE'&&e.status===409);
});

import { availableLocations, slotsAtLocation, choices, deadlineValid, groupBusinesses, localDate } from '../../../packages/schedule-client/index.ts';
const sample = {tenant_id:'tenant-a',professional_id:'p1',service_id:'s1',business:'Demo',professional:'Same name',specialty:'Demo',service:'Demo',available:true,timezone:'Asia/Kolkata',starts_at:'2026-12-08T19:00:00Z'};
test('group businesses by tenant and filter date in business timezone',()=>{
  const slots=[{...sample,id:'a'},{...sample,id:'b',professional_id:'p2'},{...sample,id:'c',tenant_id:'tenant-b'},{...sample,id:'d',available:false}];
  const groups=groupBusinesses(slots);
  assert.equal(groups.length,2);assert.equal(groups[0].length,2);
  assert.equal(localDate(sample.starts_at,sample.timezone),'2026-12-09');
  assert.deepEqual(choices(groups[0],'s1','p2','2026-12-09').map(s=>s.id),['b']);
  assert.deepEqual(choices(groups[0],'s1','p2','2026-12-08'),[]);
});
test('available locations stay scoped to current slots and keep legacy unassigned times',()=>{
  const north={...sample,id:'north',branch_name:'North'};
  const south={...sample,id:'south',branch_name:'South'};
  const legacy={...sample,id:'legacy'};
  const hidden={...sample,id:'hidden',branch_name:'Hidden',available:false};
  const slots=[south,north,legacy,hidden,{...north,id:'north-second'}];
  assert.deepEqual(availableLocations(slots).map(x=>x.label),['North','South','No branch listed']);
  assert.deepEqual(slotsAtLocation(slots,JSON.stringify('North')).map(s=>s.id),['north','north-second']);
  assert.deepEqual(slotsAtLocation(slots,'null'),[legacy]);
  assert.equal(slotsAtLocation(slots,'').length,4);
  assert.deepEqual(slotsAtLocation(slots,JSON.stringify('Hidden')),[]);
});
test('invalid finish-by time never passes selection validation',()=>{
  assert.equal(deadlineValid(sample,''),true);
  assert.equal(deadlineValid(sample,'invalid'),false);
  assert.equal(deadlineValid(sample,sample.starts_at),false);
  assert.equal(deadlineValid(sample,'2026-12-08T19:30:00Z'),true);
});

import { tokenLabel } from '../../../packages/schedule-client/index.ts';
test('token display uses a server-issued positive integer and never fabricates a number',()=>{
  assert.equal(tokenLabel(1),'WF-0001');
  assert.equal(tokenLabel(12345),'WF-12345');
  for(const invalid of [undefined, null, 0, -1, 1.5, '1', Infinity])assert.equal(tokenLabel(invalid),'Token unavailable');
});

import { calendarDays, catalogDayPath } from '../../../packages/schedule-client/index.ts';
test('calendar navigation uses civil days across month and year boundaries',()=>{
  assert.deepEqual(calendarDays('2026-12-30',4),['2026-12-30','2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(calendarDays('2026-02-30',3),[]);
  assert.deepEqual(calendarDays('2026-12-30',367),[]);
  assert.equal(calendarDays('2026-12-07',60).length,60);
  assert.equal(catalogDayPath('a&b','2026-12-08'),'/schedule/catalog?limit=100&tenant_id=a%26b&day=2026-12-08');
});
