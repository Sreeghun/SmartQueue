import { expect, test } from '@playwright/test';

test('counter refresh requires a fresh review and identical retries keep their key', async ({page})=>{
  const tenant={id:'review-tenant',name:'Synthetic tenant',timezone:'UTC',status:'active',role:'counter_staff'};
  const session={session_id:'review-session',user_id:'operator',expires_at:new Date(Date.now()+3600000).toISOString(),
    can_use_operations:false,can_use_queue:true};
  const row={id:'review-counter',name:'Review counter',service:'Consultation',session_id:'review-lane',
    session_status:'open',waiting:2,next_token:{id:'ticket-81',number:81,version:1},active:null};
  const calls=[];
  const path='/queue/sessions/'+row.session_id;
  let noAccess=false;
  let deferRefresh=null;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(endpoint==='/queue/my-counters'){
      if(noAccess)return route.fulfill({status:403,json:{code:'PERMISSION_DENIED',message:'No access.'}});
      const snapshot=structuredClone(row);
      if(deferRefresh)await deferRefresh;
      return route.fulfill({json:[snapshot]});
    }
    if(endpoint===path+'/dispatch-options')return route.fulfill({json:{
      counters:[{id:row.id}],slots:[{id:'reserve',professional:'Synthetic professional',starts_at:new Date().toISOString()}],
      timezone:'UTC',
    }});
    if(endpoint===path+'/call-next'){
      calls.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});
      if(calls.length===1)return route.abort();
      return route.fulfill({json:{token_number:row.next_token.number}});
    }
    const result={'/auth/web/session':session,'/tenants':{items:[tenant]}}[endpoint];
    return route.fulfill(result?{json:result}:{status:404});
  });
  await page.goto('/queue');
  const review=page.getByRole('button',{name:'Find walk-in reserves'});
  const refresh=page.getByRole('button',{name:'Refresh counters'});
  const reserve=page.getByLabel('Walk-in reserve');
  const choose=async()=>{await review.click();await reserve.selectOption('reserve');};
  await choose();
  let finishOld;
  deferRefresh=new Promise(resolve=>{finishOld=resolve;});
  const oldRequest=page.waitForRequest(req=>req.url().endsWith('/queue/my-counters'));
  await refresh.click();
  const pendingRequest=await oldRequest;
  const oldResponse=page.waitForResponse(response=>response.request()===pendingRequest);
  // The earlier request captured version 1 and will return after the newer read.
  deferRefresh=null;
  row.next_token.version=2;
  await refresh.click();
  await expect(page.getByText('The reviewed queue token or counter changed.',{exact:false})).toBeVisible();
  finishOld();
  await oldResponse;
  await expect(reserve).toHaveCount(0);
  await choose();
  row.next_token={id:'ticket-82',number:82,version:1};
  await refresh.click();
  await expect(page.getByText('WF-0082',{exact:true})).toBeVisible();
  await expect(reserve).toHaveCount(0);
  expect(calls).toHaveLength(0);
  await choose();
  const call=page.getByRole('button',{name:'Call WF-0082'});
  let releaseRefresh;
  deferRefresh=new Promise(resolve=>{releaseRefresh=resolve;});
  const refreshStarted=page.waitForRequest(req=>req.url().endsWith('/queue/my-counters'));
  await refresh.click();
  await refreshStarted;
  await expect(call).toBeDisabled();
  await page.locator('form').filter({has:reserve}).dispatchEvent('submit');
  expect(calls).toHaveLength(0);
  releaseRefresh();
  deferRefresh=null;
  await expect(call).toBeEnabled();
  await call.click();
  await expect.poll(()=>calls.length).toBe(1);
  await expect(page.getByRole('heading',{name:'Counter action not confirmed'})).toBeFocused();
  await expect(call).toHaveCount(0);
  await refresh.press('Enter');
  await expect(page.getByRole('status').filter({hasText:'Counter status refreshed'})).toBeVisible();
  expect(calls).toHaveLength(1);
  await choose();
  await expect(call).toBeEnabled();
  await call.click();
  await expect(page.getByText('WF-0082 called to Review counter.')).toBeVisible();
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[1].body).toEqual({counter_id:row.id,slot_id:'reserve',expected_token_id:'ticket-82',expected_version:1});
  await choose();
  noAccess=true;
  await refresh.click();
  await expect(page.getByRole('alert').filter({hasText:'No access.'})).toBeVisible();
  await expect(reserve).toHaveCount(0);
  expect(calls).toHaveLength(2);
});
