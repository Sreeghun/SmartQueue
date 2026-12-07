import {test,expect} from '@playwright/test';

test('private ticket screen discards an in-flight prior ticket when its link changes',async({page})=>{
  const first='A'.repeat(43);
  const revoked='B'.repeat(43);
  const publicPath='/api/v1/ticket-status';
  const requests=[];
  let releasePrevious;
  const previousResponse=new Promise(resolve=>{releasePrevious=resolve;});
  let finishPrevious;
  const previousFinished=new Promise(resolve=>{finishPrevious=resolve;});
  let firstCalls=0;

  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const headers=await req.allHeaders();
    requests.push(headers.authorization);
    expect(url.pathname).toBe(publicPath);
    expect(url.search).toBe('');
    expect(req.method()).toBe('GET');
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['x-winterfell-session']).toBeUndefined();
    expect(headers['x-tenant-id']).toBeUndefined();
    if(headers.authorization==='Ticket '+first){
      if(++firstCalls===1){
        await route.fulfill({json:{token_number:771,business_date:'2026-12-07',status:'waiting'}});
        return;
      }
      try{
        await previousResponse;
        // An aborted browser fetch can still finish upstream. Do not omit the late response.
        await route.fulfill({json:{token_number:771,business_date:'2026-12-07',status:'called'}});
      }catch(error){
        if(!/aborted|invalid interception|not found/i.test(String(error)))throw error;
      }finally{finishPrevious();}
      return;
    }
    expect(headers.authorization).toBe('Ticket '+revoked);
    await route.fulfill({status:404,json:{code:'RESOURCE_NOT_FOUND'}});
  });

  try{
    await page.goto('/ticket-status#'+first);
    await expect(page.getByText('WF-0771',{exact:true})).toBeVisible();
    await expect(page.getByText('Waiting',{exact:true})).toBeVisible();
    // Simulate refocusing the visible tab to start another request without a sleep.
    const pending=page.waitForRequest(request=>new URL(request.url()).pathname===publicPath);
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await pending;
    await page.evaluate(reference=>{window.location.hash=reference;},revoked);
    await expect(page.getByText('This ticket link is unavailable. Ask reception for help.')).toBeVisible();
    releasePrevious();
    await previousFinished;
    await expect(page.getByText('WF-0771',{exact:true})).toHaveCount(0);
    await expect(page.getByText('Called',{exact:true})).toHaveCount(0);
    expect(requests).toEqual(['Ticket '+first,'Ticket '+first,'Ticket '+revoked]);
  }finally{releasePrevious();}
});
