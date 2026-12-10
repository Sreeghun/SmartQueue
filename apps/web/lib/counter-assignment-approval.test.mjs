import test from 'node:test';
import assert from 'node:assert/strict';
import {browserRequest} from '../../../packages/schedule-client/browser.ts';

test('counter staff grant leaves only for the exact assignment-add request',async t=>{
  const path='/queue/counters/3e21dd28-1674-48b0-afdf-9dce983226dd/assignments/aea220b0-6645-4b6c-81aa-19601327fd2a';
  const grant='g'.repeat(43);
  const options={method:'PUT',sessionRef:'session',tenant:'tenant',staffApproval:grant,body:{assigned:true}};
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:204}));
  for(const [target,draft] of [
    [path+'/step-up',options],[path+'?elsewhere=true',options],[path,{...options,method:'POST'}],
    [path,{...options,body:{assigned:false}}],[path,{...options,body:{assigned:true,label:'extra'}}],
    [path,{...options,tenant:''}],[path,{...options,staffApproval:'not-valid'}],
  ])await assert.rejects(browserRequest('',target,draft),TypeError);
  assert.equal(fetch.mock.callCount(),0);
  await browserRequest('',path,options);
  assert.equal(fetch.mock.calls[0].arguments[1].headers['X-Winterfell-Staff-Approval'],grant);
});
