import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicAddressMapsUrl} from '../../../../../packages/schedule-client/public-address-maps.ts';

test('map handoff encodes only the public branch address as a search',()=>{
  const address='1 Demo Plaza &origin=Private, హనుమకొండ #2';
  const url=new URL(publicAddressMapsUrl(' '+address+' '));
  assert.equal(url.origin,'https://www.google.com');
  assert.equal(url.pathname,'/maps/search/');
  assert.deepEqual([...url.searchParams],[['api','1'],['query',address]]);
  assert.equal(url.hash,'');
});

test('invalid, blank and oversized address values have no external handoff',()=>{
  for(const value of [null,undefined,4,'','','\nDemo','Demo\u2028Plaza','\uD800','a'.repeat(241),'🙂'.repeat(240)]){
    assert.equal(publicAddressMapsUrl(value),null);
  }
  assert.notEqual(publicAddressMapsUrl('a'.repeat(240)),null);
});
