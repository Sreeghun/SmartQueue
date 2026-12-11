import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:'+(process.env.SMARTQUEUE_WAITLIST_API_PORT??'8188');
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
const endpoint='/appointment-waitlist';

test('real appointment waitlist joins without booking, keeps accounts private and updates staff count',async({page,browser,baseURL,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const api=await playwright.request.newContext();
  const contexts=[];
  let smallHistoryPage=false;
  const historyReads=[];

  async function call(path,method='GET',headers={},data,expected=200){
    const response=await api.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  async function account(role){
    const identity='waitlist-'+role+'+'+randomUUID()+'@example.com';
    const challenge=await call('/auth/register','POST',{}, {channel:'email',identifier:identity},202);
    // Do not let one synthetic login populate the request jar used for a different account.
    const login=await playwright.request.newContext();
    try {
      const signed=await login.post(backend+'/api/v1/auth/web/verify-otp',{headers:web,
        data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
      expect(signed.status()).toBe(200);
      const member=await signed.json();
      const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
      expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
      return {identity,cookie,auth:{...web,Cookie:cookie,'X-Winterfell-Session':member.session_id}};
    } finally {
      await login.dispose();
    }
  }
  const create=(path,headers,data)=>call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);

  async function relay(target,account){
    await target.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=await req.allHeaders(),url=new URL(req.url());
      const headers={...web};
      if(url.pathname!=='/api/v1'+endpoint+'/options')headers.Cookie=account.cookie;
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const data=req.postDataBuffer();
      if(smallHistoryPage&&req.method()==='GET'&&url.pathname==='/api/v1'+endpoint){
        historyReads.push(url.searchParams.get('after'));
        // Exercise the real cursor with two synthetic rows instead of filling a production-sized page.
        url.searchParams.set('limit','1');
      }
      const response=await api.fetch(backend+url.pathname+url.search,{method:req.method(),headers,
        ...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
  }
  async function extraPage(account){
    const context=await browser.newContext({baseURL});
    contexts.push(context);
    const target=await context.newPage();
    await relay(target,account);
    return target;
  }
  const dwell=ms=>new Promise(resolve=>setTimeout(resolve,ms));

  try{
    const owner=await account('owner');
    const customer=await account('customer');
    const other=await account('other');
    const tenantName='Maple Studio (appointment waitlist)';
    const serviceName='Unscheduled consultation';
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const tenant=await create('/tenants',owner.auth,{name:tenantName,slug:'qa-'+randomUUID(),
      category:'salon',timezone:'UTC'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create('/services',scope,{name:serviceName,duration_min:30,capacity:1});
    expect(await call('/schedule/catalog?tenant_id='+tenant.id)).toEqual([]);
    expect((await call(endpoint+'/options?service_id='+service.id)).items).toEqual([
      {service_id:service.id,business:tenantName,service:serviceName,timezone:'UTC'},
    ]);

    await relay(page,customer);
    await page.goto('/book');
    const section=page.getByRole('region',{name:'Appointment waitlist'});
    await expect(section.getByText('Joining does not reserve or confirm an appointment.',{exact:false})).toBeVisible();
    const options=section.getByLabel('Waitlist service');
    await expect(options).toBeVisible();
    while(!await options.locator('option[value="'+service.id+'"]').count()){
      const more=section.getByRole('button',{name:'Load more services',exact:true});
      await expect(more).toBeVisible();
      const previous=await options.locator('option').count();
      const [response]=await Promise.all([
        page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1'+endpoint+'/options'),
        more.click(),
      ]);
      const batch=(await response.json()).items;
      expect(batch.length,'seed service should appear before cursor pages run out').toBeGreaterThan(0);
      await expect(options.locator('option')).toHaveCount(previous+batch.length);
    }
    await section.scrollIntoViewIfNeeded();
    await options.selectOption(service.id);
    await section.getByLabel('Preferred date').fill(day);
    await section.getByRole('button',{name:'Join waitlist'}).click();
    await expect(section.getByText('You joined the appointment waitlist. No appointment was reserved.')).toBeVisible();
    const entryRow=section.locator('article').filter({hasText:tenantName+' / '+serviceName});
    await expect(entryRow.getByText(/Waiting$/)).toBeVisible();
    const entries=(await call(endpoint,'GET',customer.auth)).items;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({service_id:service.id,day,status:'waiting',version:1});
    expect(await call('/schedule/bookings','GET',customer.auth)).toEqual([]);
    if(demo)await dwell(7000);

    expect((await call(endpoint,'GET',other.auth)).items).toEqual([]);
    expect(await call(endpoint+'/'+entries[0].id+'/cancel','PATCH',other.auth,{expected_version:1},404))
      .toMatchObject({code:'RESOURCE_NOT_FOUND'});
    const otherPage=await extraPage(other);
    await otherPage.goto('/book');
    await expect(otherPage.getByRole('region',{name:'Appointment waitlist'})
      .getByText('You do not have any appointment waitlist entries.')).toBeVisible();
    await otherPage.close();

    const staffPage=await extraPage(owner);
    await staffPage.goto('/operations?tab=waitlist');
    const staff=staffPage.getByRole('region',{name:'Appointment waitlist'});
    await staff.scrollIntoViewIfNeeded();
    await staff.getByLabel('Waitlist service').selectOption(service.id);
    await staff.getByLabel('Waitlist date (UTC)',{exact:true}).fill(day);
    await staff.getByRole('button',{name:'View waitlist'}).click();
    await expect(staff.getByText('1 customer waiting',{exact:true})).toBeVisible();
    await expect(staff.getByText(customer.identity,{exact:false})).toHaveCount(0);
    if(demo){await staffPage.bringToFront();await dwell(8000);}

    if(demo)await page.bringToFront();
    await entryRow.getByRole('button',{name:/^Cancel waitlist entry for /}).click();
    await expect(entryRow.getByText(/Waiting$/)).toBeVisible();
    await entryRow.getByRole('button',{name:'Confirm leaving waitlist'}).click();
    await expect(section.getByText('Waitlist entry cancelled.',{exact:true})).toBeVisible();
    await expect(entryRow.getByText(/Cancelled$/)).toBeVisible();
    expect((await call(endpoint,'GET',customer.auth)).items[0]).toMatchObject({
      id:entries[0].id,status:'cancelled',version:2,
    });
    expect(await call('/schedule/bookings','GET',customer.auth)).toEqual([]);

    if(demo)await staffPage.bringToFront();
    await staff.getByRole('button',{name:'View waitlist'}).click();
    await expect(staff.getByText('0 customers waiting',{exact:true})).toBeVisible();
    if(demo)await dwell(10000);
    const anotherDate=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const another=await create(endpoint,customer.auth,{service_id:service.id,day:anotherDate});
    await call(endpoint+'/'+another.id+'/cancel','PATCH',customer.auth,{expected_version:another.version});
    smallHistoryPage=true;
    await page.reload();
    const older=section.getByRole('button',{name:'Load older waitlist entries',exact:true});
    await expect(older).toBeVisible();
    await expect(entryRow).toHaveCount(1);
    if(process.env.SMARTQUEUE_CAPTURE_WAITLIST_HISTORY==='1'){
      await older.scrollIntoViewIfNeeded();
      await page.screenshot({path:testInfo.outputPath('waitlist-older-entries.png'),animations:'disabled'});
    }
    await older.click();
    await expect(entryRow).toHaveCount(2);
    await expect(older).toHaveCount(0);
    expect(historyReads).toEqual([null,another.id]);
    expect(await call('/schedule/bookings','GET',customer.auth)).toEqual([]);
  }finally{
    await Promise.all(contexts.map(context=>context.close()));
    await api.dispose();
  }
});
