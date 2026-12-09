import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appointmentSections,appointmentStatus,deadlineLabel,finishLabel,safeAppointmentTime} from '../../../packages/schedule-client/appointment-history.ts';
const now=Date.parse('2026-12-08T12:00:00Z');
const booking=(id,status,starts_at)=>({id,status,slot:{starts_at,timezone:'Asia/Kolkata',estimated_finish:'2026-12-08T13:30:00Z',upper_finish:'2026-12-08T13:45:00Z'},deadline:'2026-12-08T13:40:00Z',risk:'tight'});
test('active overdue is not silently moved into completed history, upcoming chronological and terminal newest first',()=>{
  const overdue=booking('a','confirmed','2026-12-08T10:00:00Z'),serving=booking('b','serving','2026-12-08T11:00:00Z'),upcoming=booking('c','confirmed','2026-12-08T13:00:00Z'),later=booking('d','confirmed','2026-12-09T13:00:00Z'),cancelled=booking('e','cancelled','2026-12-10T13:00:00Z'),completed=booking('f','completed','2026-12-07T13:00:00Z');
  assert.deepEqual(appointmentSections([later,completed,upcoming,overdue,serving,cancelled,later],now).map(s=>s.items.map(b=>b.id)),[['a','b'],['c','d'],['e','f']]);
});
test('deadline labels do not invent guarantees or warn on terminal appointments',()=>{
  const b=booking('a','confirmed','2026-12-08T13:00:00Z');
  assert.equal(deadlineLabel(b),'Deadline is tight');assert.equal(deadlineLabel({...b,status:'completed'}),null);
  assert.equal(deadlineLabel({...b,risk:'none'}),'Deadline assessment unavailable');assert.equal(appointmentStatus('invented'),'Status unavailable');
  assert.match(finishLabel(b),/not guaranteed/);assert.equal(finishLabel({...b,status:'cancelled'}),'');
  assert.equal(finishLabel({...b,slot:{...b.slot,upper_finish:'invalid'}}),'Estimated finish unavailable');
  assert.equal(safeAppointmentTime('invalid','UTC'),null);
});
