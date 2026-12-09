import {test} from 'node:test';
import assert from 'node:assert/strict';
import {businessOpeningHours} from '../lib/business-opening-hours.ts';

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
    [{...monday,opens_at:'09:00\n'}],[{...monday,opens_at:'9:00'}],[{...monday,closes_at:'08:00'}],[undefined]])
    assert.equal(businessOpeningHours({...profile,opening_hours},'demo'),null);
});
