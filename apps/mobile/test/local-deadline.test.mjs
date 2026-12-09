import assert from 'node:assert/strict';
import {test} from 'node:test';
import {latestDeadlineAnchor,localDeadline} from '../lib/local-deadline.ts';

const custom=(clock,nextDay=false)=>({kind:'custom',clock,nextDay});
const start='2026-12-10T04:30:00Z'; // 10:00 in Asia/Kolkata

test('finish-by uses the selected business day, not the device timezone',()=>{
  assert.deepEqual(localDeadline(start,'Asia/Kolkata',custom('10:40')),{ok:true,value:'2026-12-10T05:10:00.000Z'});
  assert.deepEqual(localDeadline(start,'Asia/Kolkata',custom('00:20',true)),{ok:true,value:'2026-12-10T18:50:00.000Z'});
  assert.deepEqual(localDeadline('2026-12-31T17:30:00Z','Asia/Kolkata',custom('00:15',true)),
    {ok:true,value:'2026-12-31T18:45:00.000Z'});
});

test('invalid, ambiguous, skipped or non-later times are never sent',()=>{
  for(const clock of ['','9:30','09:30','10:00','24:00','10:65'])
    assert.equal(localDeadline(start,'Asia/Kolkata',custom(clock)).ok,false);
  assert.equal(localDeadline('2026-11-01T04:00:00Z','America/New_York',custom('01:30')).ok,false);
  assert.equal(localDeadline('2026-03-08T05:00:00Z','America/New_York',custom('02:30')).ok,false);
  assert.equal(localDeadline(start,'Invalid/Zone',custom('10:40')).ok,false);
});

test('flexible and quick choices retain their prior wire semantics',()=>{
  assert.deepEqual(localDeadline(start,'Asia/Kolkata',null),{ok:true,value:''});
  assert.deepEqual(localDeadline(start,'Asia/Kolkata',{kind:'relative',minutes:60}),
    {ok:true,value:'2026-12-10T05:30:00.000Z'});
});

test('a group deadline is independently dated and must follow its latest appointment start',()=>{
  const first={starts_at:start,timezone:'Asia/Kolkata'}, last={starts_at:'2026-12-11T04:30:00Z',timezone:'Asia/Kolkata'};
  assert.equal(latestDeadlineAnchor([last,first]),last);
  assert.equal(latestDeadlineAnchor([first,last]),last);
  assert.equal(latestDeadlineAnchor([{...first,starts_at:'bad-date'},last]),null);
  assert.equal(localDeadline(last.starts_at,last.timezone,{...custom('12:45'),date:'2026-12-10'}).ok,false);
  assert.equal(localDeadline(last.starts_at,last.timezone,{...custom('12:45'),date:'2026-02-30'}).ok,false);
  assert.deepEqual(localDeadline(last.starts_at,last.timezone,{...custom('12:45'),date:'2026-12-14'}),
    {ok:true,value:'2026-12-14T07:15:00.000Z'});
});
