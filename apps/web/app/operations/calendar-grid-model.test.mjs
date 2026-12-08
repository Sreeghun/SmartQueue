import {test} from 'node:test';
import assert from 'node:assert/strict';
import {businessDay,calendarIntervals,intervalState,shiftCalendarDay,timeBand} from './calendar-grid-model.ts';
const slot=(id,starts_at,allocation='appointment',available=true)=>({id,starts_at,allocation,available,published:true,professional:'Test',service:'Test'});
test('calendar moves civil days across year and DST without hour arithmetic',()=>{
  assert.equal(shiftCalendarDay('2026-12-31',1),'2027-01-01');
  assert.equal(shiftCalendarDay('2026-03-08',1),'2026-03-09');
  assert.equal(businessDay('2026-12-31T20:00:00Z','Asia/Kolkata'),'2027-01-01');
});
test('repeated hour remains in actual chronological order with distinct offset labels',()=>{
  const a=slot('a','2026-11-01T05:30:00Z');const b=slot('b','2026-11-01T06:30:00Z');
  assert.deepEqual(calendarIntervals([b,a,slot('c','2026-11-02T06:30:00Z')],'2026-11-01','America/New_York','all'),[a,b]);
  assert.notEqual(timeBand(a.starts_at,'America/New_York'),timeBand(b.starts_at,'America/New_York'));
});
test('loaded date and capacity are strictly filtered, unavailable not represented as booked',()=>{
  const a=slot('a','2026-12-08T04:00:00Z','walk_in',false);
  const b=slot('b','2026-12-09T04:00:00Z','walk_in');
  assert.deepEqual(calendarIntervals([b,a],'2026-12-08','Asia/Kolkata','walk_in'),[a]);
  assert.match(intervalState(a),/Walk-in reserve · Unavailable/);
});
