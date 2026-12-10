import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

test('an owner can list and remove hours that a guest can see on the business profile',async({page,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const base='http://127.0.0.1:8188/api/v1';
  const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
  const api=await playwright.request.newContext();
  const guest=await playwright.request.newContext();
  let owner=true;
  try{
    const registered=await api.post(base+'/auth/register',{data:{
      channel:'email',identifier:'profile-hours+'+randomUUID()+'@example.com',
    }});
    expect(registered.status()).toBe(202);
    const verified=await api.post(base+'/auth/web/verify-otp',{headers:web,data:{
      challenge_id:(await registered.json()).challenge_id,code:'640625',
    }});
    expect(verified.status()).toBe(200);
    const cookie=verified.headers()['set-cookie']?.split(';',1)[0];
    const session=await verified.json();
    const created=await api.post(base+'/tenants',{headers:{...web,Cookie:cookie,
      'X-Winterfell-Session':session.session_id,'Idempotency-Key':randomUUID()},
      data:{name:'Opening Hours QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'}});
    expect(created.status()).toBe(201);
    const business=(await created.json()).id;
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,...(owner?{Cookie:cookie}:{})};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=request.postDataBuffer();
      const reply=await (owner?api:guest).fetch(base+url.pathname.slice('/api/v1'.length)+url.search,{
        method:request.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    const openEditor=async()=>{
      owner=true;
      await page.goto('/operations?tab=business-profile');
      await page.getByText('Listed opening hours',{exact:true}).click();
    };
    const save=async()=>{
      await page.getByRole('button',{name:'Publish details'}).click();
      await expect(page.getByText('Public profile saved.',{exact:true})).toBeVisible();
    };
    await openEditor();
    await page.getByRole('checkbox',{name:'List Monday hours'}).check();
    await page.getByLabel('Monday opens').fill('22:00');
    await page.getByLabel('Monday closes').fill('02:00');
    await expect(page.getByText('Closes the next day at 02:00.')).toBeVisible();
    await save();

    owner=false;
    await page.goto('/business/'+business);
    const hours=page.getByRole('region',{name:'Opening hours'});
    await expect(hours.getByText('Monday')).toBeVisible();
    await expect(hours.getByText('22:00–02:00 (next day)')).toBeVisible();
    await expect(hours.getByText(/Asia\/Kolkata/)).toBeVisible();
    await expect(hours.getByText('Tuesday')).toHaveCount(0);
    await hours.scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath('overnight-business-hours.png'),animations:'disabled'});

    await openEditor();
    await expect(page.getByLabel('Monday opens')).toHaveValue('22:00');
    await page.getByRole('checkbox',{name:'List Monday hours'}).uncheck();
    await save();
    owner=false;
    await page.goto('/business/'+business);
    await expect(hours.getByText(/hasn’t published opening hours/)).toBeVisible();
  }finally{await Promise.all([api.dispose(),guest.dispose()]);}
});
