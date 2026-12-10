import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,test} from '@playwright/test';
const base='http://127.0.0.1:8199/api/v1';

test('mobile rating is opt-in for a real completed visit and never repeats an uncertain save',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(45_000);
  await page.setViewportSize({width:390,height:844});
  const api=await playwright.request.newContext();
  let customer,ratings,reads=0;
  const writes=[];
  try{
    async function call(path,method='GET',data,headers={},code=200){
      const r=await api.fetch(base+path,{method,data,headers,maxRedirects:0});
      expect(r.status(),method+' '+path).toBe(code);
      return r.json();
    }
    const email=label=>label+'+'+randomUUID()+'@example.com';
    const ownerStart=await call('/auth/register','POST',{channel:'email',identifier:email('rating-owner')},{},202);
    const owner=await call('/auth/verify-otp','POST',{challenge_id:ownerStart.challenge_id,code:'640625'});
    const staff={Authorization:'Bearer '+owner.access_token};
    const create=(path,data,headers)=>call(path,'POST',data,{...headers,'Idempotency-Key':randomUUID()},201);
    const tenant=await create('/tenants',{name:'Sample Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'},staff);
    const scope={...staff,'X-Tenant-ID':tenant.id};
    const service=await create('/services',{name:'Sample consultation',duration_min:30,capacity:1},scope);
    const pro=await create('/schedule/professionals',{name:'Sample stylist',specialty:'Consultation'},scope);
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),seen=req.headers(),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(seen[key])headers[key]=seen[key];
      const path=url.pathname.slice('/api/v1'.length);
      const reply=await api.fetch(base+path+url.search,{method:req.method(),headers,
        data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(path==='/auth/verify-otp'&&reply.ok())customer={Authorization:'Bearer '+(await reply.json()).access_token};
      if(path===ratings&&req.method()==='GET')reads++;
      if(path===ratings&&req.method()==='POST'){
        expect(reply.status()).toBe(200);
        writes.push(req.postDataJSON());
        return route.fulfill({status:503,json:{message:'Response lost after successful save'}});
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email('rating-customer'));
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    const starts=Date.now()+5000;
    const slot=await create('/schedule/slots',{service_id:service.id,professional_id:pro.id,
      starts_at:new Date(starts).toISOString(),allocation:'appointment',buffer_min:0,published:true},scope);
    const booking=await create('/schedule/bookings',{slot_id:slot.id},customer);
    const reception='/schedule/reception-bookings/'+booking.id;
    const action=(action,expected_version)=>call(reception,'PATCH',{action,expected_version},scope);
    const checked=await action('check_in',booking.version);
    await delay(Math.max(0,starts-Date.now()+300));
    const started=await action('start',checked.version);
    expect((await action('complete',started.version)).status).toBe('completed');
    ratings='/account/ratings/'+booking.id;
    await page.getByRole('tab',{name:'My Token'}).click();
    await page.getByRole('button',{name:'Show past appointments (1)',exact:true}).click();
    const open=page.getByRole('button',{name:'Rate completed visit',exact:true});
    await expect(open).toBeVisible();
    expect(reads).toBe(0);
    await open.focus();
    await page.keyboard.press('Enter');
    const four=page.getByRole('button',{name:'4 out of 5 stars',exact:true});
    await four.focus();
    await page.keyboard.press('Enter');
    const save=page.getByRole('button',{name:'Save rating',exact:true});
    await save.focus();
    await page.keyboard.press('Enter');
    const check=page.getByRole('button',{name:'Check rating again',exact:true});
    await expect(check).toBeVisible();
    await expect(save).toHaveCount(0);
    await check.focus();
    await page.keyboard.press('Enter');
    await expect(four).toHaveAttribute('aria-pressed','true');
    await expect(save).toBeDisabled();
    expect(reads).toBe(2);
    expect(writes).toEqual([{stars:4}]);
    expect(await call(ratings,'GET',undefined,customer)).toEqual({stars:4});
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
