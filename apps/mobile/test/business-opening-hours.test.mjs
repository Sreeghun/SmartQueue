import {test} from 'node:test';
import assert from 'node:assert/strict';
import {branchOpeningHours,businessOpeningHours,branchHintDeadline,openingIntervalLabel} from '../lib/business-opening-hours.ts';

const profile={id:'demo',timezone:'Asia/Kolkata'};
const monday={weekday:0,opens_at:'09:00',closes_at:'17:30'};
const friday={weekday:4,opens_at:'10:00',closes_at:'15:00'};

test('only the selected public business can provide bounded, ordered hours',()=>{
  assert.deepEqual(businessOpeningHours({...profile,opening_hours:[friday,monday]},'demo'),{
    timezone:'Asia/Kolkata',rows:[{weekday:0,opening:'09:00',closing:'17:30'},{weekday:4,opening:'10:00',closing:'15:00'}],
  });
  assert.equal(businessOpeningHours(profile,'other'),null);
  assert.equal(businessOpeningHours({...profile,timezone:'Mars/Nowhere'},'demo'),null);
});

test('legacy and empty metadata are not listed; malformed hours are unavailable',()=>{
  for(const input of [profile,{...profile,opening_hours:[]}])
    assert.deepEqual(businessOpeningHours(input,'demo'),{timezone:'Asia/Kolkata',rows:[]});
  for(const opening_hours of [null,[monday,monday],[{...monday,weekday:'0'}],[{...monday,weekday:7}],
    [{...monday,opens_at:'09:00\n'}],[{...monday,opens_at:'9:00'}],[{...monday,closes_at:'09:00'}],[undefined]])
    assert.equal(businessOpeningHours({...profile,opening_hours},'demo'),null);
});


test('branch hours require an exact, eligible branch and do not fall back to business hours',()=>{
  const now=Date.parse('2027-01-01T12:00:00Z');
  const branch={name:'East & Central',timezone:'Asia/Kolkata',next_appointment:'2027-01-02T12:00:00Z',opening_hours:[friday]};
  assert.deepEqual(branchOpeningHours([branch],branch.name,now),{
    timezone:'Asia/Kolkata',rows:[{weekday:4,opening:'10:00',closing:'15:00'}],nextAppointment:branch.next_appointment,
  });
  assert.deepEqual(branchOpeningHours([{...branch,opening_hours:[]}],branch.name,now),{timezone:'Asia/Kolkata',rows:[],nextAppointment:branch.next_appointment});
  for(const value of [[],[branch,branch],[{...branch,name:'West'}],[{...branch,next_appointment:'2027-01-01T11:00:00Z'}],
    [{...branch,timezone:'Invalid/Zone'}],[{...branch,opening_hours:[friday,friday]}],null])
    assert.equal(branchOpeningHours(value,branch.name,now),null);
});

test('split periods are sorted together for both business and branch, including touching periods',()=>{
  const morning={weekday:0,opens_at:'08:00',closes_at:'09:00'};
  const opening_hours=[monday,friday,morning];
  const expected={timezone:'Asia/Kolkata',rows:[
    {weekday:0,opening:'08:00',closing:'09:00'},
    {weekday:0,opening:'09:00',closing:'17:30'},
    {weekday:4,opening:'10:00',closing:'15:00'},
  ]};
  assert.deepEqual(businessOpeningHours({...profile,opening_hours},profile.id),expected);
  assert.deepEqual(branchOpeningHours([{name:'East',timezone:profile.timezone,
    next_appointment:'2027-01-02T12:00:00Z',opening_hours}],'East',Date.parse('2027-01-01T12:00:00Z')),{...expected,nextAppointment:'2027-01-02T12:00:00Z'});
});

test('hours fail closed on partial overlap, containment, third interval, or oversized payload',()=>{
  const other=(opens_at,closes_at)=>({weekday:0,opens_at,closes_at});
  for(const opening_hours of [
    [monday,other('16:00','20:00')],
    [monday,other('10:00','12:00')],
    [monday,other('17:30','18:00'),other('18:00','19:00')],
    Array.from({length:15},()=>monday),
  ]) assert.equal(businessOpeningHours({...profile,opening_hours},profile.id),null);
  const fullWeek=Array.from({length:7},(_,weekday)=>[
    {weekday,opens_at:'09:00',closes_at:'12:00'},
    {weekday,opens_at:'13:00',closes_at:'17:00'},
  ]).flat();
  assert.equal(businessOpeningHours({...profile,opening_hours:fullWeek},profile.id)?.rows.length,14);
});

test('overnight intervals are labeled next day and may touch the next opening, including week wrap',()=>{
  const interval=(weekday,opens_at,closes_at)=>({weekday,opens_at,closes_at});
  const entries=[interval(6,'22:00','02:00'),interval(0,'02:00','08:30'),interval(1,'22:00','02:00'),interval(2,'02:00','08:30')];
  const result=businessOpeningHours({...profile,opening_hours:entries},profile.id);
  assert.deepEqual(result.rows.map(openingIntervalLabel),
    ['02:00–08:30','22:00–02:00 (next day)','02:00–08:30','22:00–02:00 (next day)']);
  const now=Date.parse('2027-01-01T12:00:00Z');
  assert.deepEqual(branchOpeningHours([{name:'East',timezone:profile.timezone,next_appointment:'2027-01-02T12:00:00Z',
    opening_hours:entries}],'East',now),{...result,nextAppointment:'2027-01-02T12:00:00Z'});
});

test('overnight overlap is rejected on the following day and on Sunday into Monday',()=>{
  const interval=(weekday,opens_at,closes_at)=>({weekday,opens_at,closes_at});
  for(const opening_hours of [
    [interval(1,'22:00','02:00'),interval(2,'01:59','08:30')],
    [interval(0,'01:59','08:30'),interval(6,'22:00','02:00')],
    [interval(6,'18:00','23:00'),interval(6,'22:00','02:00')],
  ]) assert.equal(businessOpeningHours({...profile,opening_hours},profile.id),null);
});

test('only the exact eligible named branch can provide a bounded single-line public address',()=>{
  const now=Date.parse('2027-01-01T12:00:00Z');
  const branch={name:'East',timezone:profile.timezone,next_appointment:'2027-01-02T12:00:00Z'};
  const public_address='  42 Test Lane, Hanamkonda  ';
  const withAddress={...branch,public_address};
  assert.deepEqual(branchOpeningHours([withAddress],branch.name,now),
    {timezone:profile.timezone,rows:[],publicAddress:public_address.trim(),nextAppointment:branch.next_appointment});
  assert.equal(branchOpeningHours([withAddress],'West',now),null);
  assert.deepEqual(businessOpeningHours({...profile,public_address},profile.id),
    {timezone:profile.timezone,rows:[]});
  const longest='x'.repeat(240);
  assert.equal(branchOpeningHours([{...branch,public_address:longest}],branch.name,now)?.publicAddress,longest);
  for(const value of [null,undefined,12,'  ','Line 1\nLine 2','Line 1\tLine 2','Line 1\u2028Line 2','x'.repeat(241)]){
    assert.deepEqual(branchOpeningHours([{...branch,public_address:value,opening_hours:[monday]}],branch.name,now),
      {timezone:profile.timezone,rows:[{weekday:0,opening:'09:00',closing:'17:30'}],nextAppointment:branch.next_appointment});
  }
});


test('branch hint requires an aware real date and expires at start or the freshness limit',()=>{
  const now=Date.parse('2027-01-01T12:00:00Z');
  const near='2027-01-01T12:00:30Z',far='2027-01-02T17:30:00+05:30';
  const branch={name:'East',timezone:profile.timezone};
  assert.equal(branchOpeningHours([{...branch,next_appointment:far}],'East',now)?.nextAppointment,far);
  assert.equal(branchHintDeadline(near,now),now+30_000);
  assert.equal(branchHintDeadline(far,now),now+60_000);
  for(const value of ['2027-01-02T12:00:00','2027-02-30T12:00:00Z','2027-01-01T12:00:00Z','2027-01-02T12:00:00+99:00']){
    assert.equal(branchOpeningHours([{...branch,next_appointment:value}],'East',now),null);
  }
});
