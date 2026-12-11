import {expect,test} from '@playwright/test';

test('billing-only administrator reads separate test ledger counts; overview-only administrator cannot',async({browser,playwright,baseURL},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_PLATFORM_SUBSCRIPTION_STATUS!=='1','Requires fresh separate test tenant and billing PostgreSQL databases.');
  const emptyLedger=process.env.SMARTQUEUE_ACTUAL_EMPTY_LEDGER==='1';
  const port=Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188);
  expect(Number.isInteger(port)&&port>=1024&&port<=65535).toBe(true);
  const api=await playwright.request.newContext({baseURL:`http://127.0.0.1:${port}/api/v1/`});
  const overview='platform/admin/overview', subscriptions='platform/admin/subscription-status';
  const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
  const contexts=[];
  async function signIn(identifier){
    const auth=await playwright.request.newContext({baseURL:`http://127.0.0.1:${port}/api/v1/`});
    try{
      const challenge=await auth.post('auth/login',{data:{channel:'email',identifier}});
      expect(challenge.status()).toBe(202);
      const verified=await auth.post('auth/web/verify-otp',{
        headers:web,data:{challenge_id:(await challenge.json()).challenge_id,code:'640625'},
      });
      expect(verified.status()).toBe(200);
      const session=await verified.json(), cookie=verified.headers()['set-cookie'].split(';',1)[0];
      expect(cookie).toMatch(/^__Host-wf_session=/);
      return {...web,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    }finally{await auth.dispose();}
  }
  async function dashboard(headers){
    const context=await browser.newContext({baseURL,viewport:{width:390,height:850},reducedMotion:'reduce'});
    contexts.push(context);
    const page=await context.newPage();
    const requests=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.slice('/api/v1/'.length);
      expect(req.method()).toBe('GET');
      if(!['auth/web/session',overview,subscriptions].includes(path))return route.fulfill({status:404,json:{}});
      if(path===subscriptions){
        expect(req.headers()['x-winterfell-session']).toBe(headers['X-Winterfell-Session']);
        expect(req.headers()['x-tenant-id']).toBeUndefined();
        requests.push(path);
      }
      const response=await api.get(path,{headers});
      return route.fulfill({status:response.status(),contentType:'application/json',
        headers:{'cache-control':response.headers()['cache-control']??'no-store'},body:await response.body()});
    });
    await page.goto('/platform-admin');
    return {page,requests,section:page.getByRole('region',{name:'Subscription status'})};
  }
  try{
    const billing=await signIn('platform-subscription-qa@example.com');
    const reporting=await signIn('platform-overview-qa@example.com');
    expect((await api.get(overview,{headers:billing})).status()).toBe(403);
    expect((await api.get(overview,{headers:reporting})).status()).toBe(200);
    expect((await api.get(subscriptions,{headers:reporting})).status()).toBe(403);
    const allowed=await dashboard(billing);
    await expect(allowed.page.getByText('This account does not have access to platform administration.')).toBeVisible();
    expect(allowed.requests).toEqual([]);
    const reply=allowed.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/'+subscriptions);
    await allowed.section.getByRole('button',{name:'Show subscription status'}).click();
    const accepted=await reply;
    expect(accepted.status()).toBe(200);
    expect(accepted.headers()['cache-control']).toContain('no-store');
    if(emptyLedger){
      expect(await accepted.json()).toEqual({asOf:expect.stringMatching(/Z$|\+00:00$/),active:0,grace:0,expired:0,noPaidPeriod:0,activeExpiringWithinSevenDays:0});
      await expect(allowed.section.getByRole('status')).toContainText('No businesses are tracked in the test ledger at this snapshot.');
      await expect(allowed.section.locator('dd')).toHaveCount(0);
    }else{
      expect(await accepted.json()).toEqual({asOf:expect.stringMatching(/Z$|\+00:00$/),active:3,grace:1,expired:2,noPaidPeriod:4,activeExpiringWithinSevenDays:1});
      await expect(allowed.section.locator('dd')).toHaveText(['3','1','2','4']);
      await expect(allowed.section.getByText('40% active or in grace')).toBeVisible();
      await expect(allowed.section.getByText('4 of 10 businesses tracked in the test ledger at the time above.')).toBeVisible();
      await expect(allowed.section.getByText('Expiring in the next 7 days: 1 of 3 active subscriptions.')).toBeVisible();
    }
    expect(allowed.requests).toEqual([subscriptions]);
    expect(await allowed.page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await allowed.section.screenshot({path:info.outputPath('platform-subscription-status-test-data.png'),animations:'disabled'});
    const denied=await dashboard(reporting);
    const deniedRead=denied.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/'+subscriptions);
    await denied.section.getByRole('button',{name:'Show subscription status'}).click();
    expect((await deniedRead).status()).toBe(403);
    await expect(denied.section.locator('dd')).toHaveCount(0);
  }finally{
    await Promise.all(contexts.map(context=>context.close()));
    await api.dispose();
  }
});
