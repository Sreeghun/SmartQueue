import {test} from 'node:test';
import assert from 'node:assert/strict';
import {availabilityLifetime,professionalComparison,publishedAppointments,visibleBranches} from './profile-data.ts';
const business='31883db4-e390-4d0c-9b74-20bee9a960ff',professional='5a93f0c5-a1cd-4c32-a248-aced824ff8c0';
const now=Date.parse('2026-12-08T09:00:00Z');
const slot={id:'a',tenant_id:business,professional_id:professional,professional:'Synthetic professional',service:'Cut',branch_name:'North',timezone:'Asia/Kolkata',allocation:'appointment',available:true,published:true,starts_at:'2026-12-08T10:00:00Z'};
test('comparison never includes explicitly unpublished or foreign appointments',()=>{
  const rows=[slot,{...slot,id:'b',tenant_id:'foreign',service:'Foreign service'},{...slot,id:'c',published:false,service:'Private service'},{...slot,id:'d',service:'Trim',starts_at:'2026-12-08T11:00:00Z'}];
  assert.deepEqual(publishedAppointments(rows,business,now).map(s=>s.id),['a','d']);
  const result=professionalComparison(rows,business,now);
  assert.equal(result.length,1);assert.equal(result[0].next.id,'a');assert.deepEqual(result[0].services,['Cut','Trim']);
});
test('branch comparison filters expired rows and orders real next appointments',()=>{
  const a={name:'North',timezone:'UTC',next_appointment:'2026-12-08T11:00:00Z'},b={...a,name:'South',next_appointment:'2026-12-08T10:00:00Z'};
  assert.deepEqual(visibleBranches([a,b,{...a,name:'Expired',next_appointment:'2026-12-08T08:00:00Z'},{...a,name:'Invalid',timezone:'unknown'}],now),[b,a]);
  assert.equal(availabilityLifetime([slot],now),60000);assert.equal(availabilityLifetime([{...slot,starts_at:'2026-12-08T09:00:05Z'}],now),5000);
});
