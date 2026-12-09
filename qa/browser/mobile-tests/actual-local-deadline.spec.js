import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

test('mobile booking sends the business-local finish-by time only after accepting the current risk',async({page,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60_000);
  const api=await playwright.request.newContext();
  const base='http://127.0.0.1:8199/api/v1';
  try{
    async function call(path, method='GET', data, headers={}, status=200){
      const r=await api.fetch(base+path,{method,data,headers,maxRedirects:0});
      expect(r.status(),path).toBe(status);
      return r.json();
    }
    const email=label=>label+'+'+randomUUID()+'@example.com';
    const challenge=await call('/auth/register','POST',{channel:'email',identifier:email('deadline-owner')},{},202);
    const owner=await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'});
    const create=(path,data,tenant)=>call(path,'POST',data,{Authorization:'Bearer '+owner.access_token,
      'Idempotency-Key':randomUUID(),...(tenant?{'X-Tenant-ID':tenant}:{} )},201);
    const tenant=await create('/tenants',{name:'Deadline QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const service=await create('/services',{name:'Deadline QA Trim',duration_min:30,capacity:1},tenant.id);
    const professional=await create('/schedule/professionals',{name:'Deadline QA Stylist',specialty:'Trim'},tenant.id);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slot=await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:day+'T04:30:00Z',allocation:'appointment',published:true},tenant.id);
    const writes=[];
    let customerToken;
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      if(req.method()==='POST'&&url.pathname.endsWith('/schedule/bookings'))writes.push(req.postDataJSON());
      const reply=await api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(url.pathname.endsWith('/auth/verify-otp')&&reply.ok())customerToken=(await reply.json()).access_token;
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email('deadline-visitor'));
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    await page.getByRole('tab',{name:'Explore'}).click();
    await page.getByLabel('Search',{exact:true}).fill(tenant.name);
    await page.getByRole('button',{name:'Explore availability'}).click();
    await page.getByRole('button',{name:/Deadline QA Stylist.*Deadline QA Trim/}).click();
    const confirm=page.getByRole('button',{name:'Confirm appointment'});
    const input=page.getByLabel('Finish-by time (HH:MM)',{exact:true});
    await expect(input).toHaveCount(0);
    await page.getByRole('button',{name:'Set a finish-by time'}).click();
    await input.fill('09:59');
    await expect(page.getByText('Choose a finish-by time after the appointment starts.')).toBeVisible();
    await expect(confirm).toBeDisabled();
    await input.fill('10:20');
    await expect(confirm).toBeDisabled();
    await page.getByRole('button',{name:'Accept estimated deadline risk'}).click();
    await expect(confirm).toBeEnabled();
    await input.fill('10:25');
    await expect(confirm).toBeDisabled();
    await expect(page.getByText(/Use the business’s local time \(Asia\/Kolkata\)/)).toBeVisible();
    expect(writes).toEqual([]);
    await page.getByRole('button',{name:'Accept estimated deadline risk'}).click();
    await input.scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath('mobile-finish-by.png'),animations:'disabled'});
    await confirm.click();
    await expect(page.getByText('Appointment confirmed. See My Token for details.')).toBeVisible();
    expect(writes).toEqual([{slot_id:slot.id,deadline:day+'T04:55:00.000Z',accept_risk:true}]);
    const appointments=await call('/schedule/bookings','GET',undefined,{Authorization:'Bearer '+customerToken});
    expect(appointments).toHaveLength(1);
    expect(Date.parse(appointments[0].deadline)).toBe(Date.parse(writes[0].deadline));
  }finally{await api.dispose();}
});
