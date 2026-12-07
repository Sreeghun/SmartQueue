import assert from 'node:assert/strict';
import test from 'node:test';
import { browserRequest } from '../../../packages/schedule-client/browser.ts';
import { ApiFailure } from '../../../packages/schedule-client/index.ts';

test('browser session restoration uses cookie credentials but never bearer authorization', async t => {
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'/api/v1/auth/web/session');
    assert.equal(opts.credentials,'include');
    assert.equal(opts.headers['X-Winterfell-Web'],'1');
    assert.equal(opts.headers.Authorization,undefined);
    assert.equal(opts.redirect,'error');
    return Response.json({session_id:'reference'});
  });
  assert.deepEqual(await browserRequest('','/auth/web/session'),{session_id:'reference'});
});
test('cookie-authenticated writes bind the current session and preserve idempotency', async t => {
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    assert.equal(opts.credentials,'include');
    assert.equal(opts.headers['X-Winterfell-Session'],'reference');
    assert.equal(opts.headers['X-Tenant-ID'],'tenant');
    assert.equal(opts.headers['Idempotency-Key'],'key');
    assert.equal(opts.headers.Authorization,undefined);
    return Response.json({ok:true});
  });
  await browserRequest('','/schedule/reception-bookings',{sessionRef:'reference',tenant:'tenant',key:'key',method:'POST',body:{slot_id:'slot'}});
});
test('public discovery omits session cookies and no credential appears in browser storage', async t => {
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.headers['X-Winterfell-Session'],undefined);
    return Response.json([]);
  });
  assert.deepEqual(await browserRequest('','/schedule/catalog'),[]);
});
test('server Retry-After is exposed to the OTP form', async t => {
  t.mock.method(globalThis,'fetch',async ()=>Response.json({code:'OTP_RATE_LIMIT',message:'Wait'},{status:429,headers:{'Retry-After':'60'}}));
  await assert.rejects(browserRequest('','/auth/login'),e=>e instanceof ApiFailure&&e.status===429&&e.retryAfter===60);
});
test('an authenticated dependent archive succeeds without a response body', async t => {
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'/api/v1/account/dependents/profile-id');
    assert.equal(opts.method,'DELETE');
    assert.equal(opts.credentials,'include');
    assert.equal(opts.headers['X-Winterfell-Session'],'reference');
    return new Response(null,{status:204});
  });
  assert.equal(await browserRequest('','/account/dependents/profile-id',{method:'DELETE',sessionRef:'reference'}),undefined);
});
