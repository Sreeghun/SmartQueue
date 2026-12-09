import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('Expo shows the selected business’s published hours without writing or blocking booking',async({page,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  const base='http://127.0.0.1:8199/api/v1';
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const reply=await api.fetch(base+path,{method,data,headers});
      expect(reply.status(),path).toBe(status);
      return reply.json();
    }
    const challenge=await call('/auth/register','POST',{
      channel:'email',identifier:'mobile-hours+'+randomUUID()+'@example.com',
    },{},202);
    const session=await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'});
    const owner={Authorization:'Bearer '+session.access_token};
    const tenant=await call('/tenants','POST',{
      name:'Mobile Hours QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata',
    },{...owner,'Idempotency-Key':randomUUID()},201);
    const scope={...owner,'X-Tenant-ID':tenant.id,'Idempotency-Key':randomUUID()};
    const service=await call('/services','POST',{name:'Mobile Hours Trim',duration_min:30,capacity:1},scope,201);
    const professional=await call('/schedule/professionals','POST',{name:'Mobile Hours Stylist',specialty:'Trim'},scope,201);
    await call('/schedule/slots','POST',{service_id:service.id,professional_id:professional.id,
      starts_at:new Date(Date.now()+7200000).toISOString(),allocation:'appointment',published:true},scope,201);
    await call('/businesses/profile','POST',{locality:'Synthetic Demo',description:'Test listing',opening_hours:[
      {weekday:0,opens_at:'09:00',closes_at:'17:30'},
    ]},scope);
    let hoursRequests=0;
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET')writes.push(url.pathname);
      if(url.pathname===`/api/v1/businesses/${tenant.id}/profile`){
        expect(req.headers().authorization).toBeUndefined();
        hoursRequests++;
        // An hours outage must not replace or disable the schedule.
        if(hoursRequests===1)return route.fulfill({status:503,json:{detail:'QA transient failure'}});
      }
      const result=await api.get(base+url.pathname.slice('/api/v1'.length)+url.search);
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Explore'}).click();
    await page.getByRole('button',{name:'Explore availability'}).click();
    expect(hoursRequests).toBe(0);
    await page.getByRole('button',{name:'View opening hours'}).click();
    await expect(page.getByText(/Could not load opening hours/)).toBeVisible();
    await expect(page.getByRole('button',{name:/Mobile Hours Stylist.*Mobile Hours Trim/})).toBeVisible();
    await page.getByRole('button',{name:'Retry opening hours'}).click();
    await expect(page.getByText('09:00–17:30',{exact:true})).toBeVisible();
    await expect(page.getByText('Monday',{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Hide opening hours"}).scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath("mobile-opening-hours.png"),animations:"disabled"});
    await expect(page.getByText(/Business-provided hours \(Asia\/Kolkata\)/)).toBeVisible();
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await expect(page.getByText('09:00–17:30',{exact:true})).toHaveCount(0);
    expect(hoursRequests).toBe(2);
    expect(writes).toEqual([]);
  }finally{await api.dispose();}
});
