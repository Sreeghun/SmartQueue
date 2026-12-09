import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};
const waitlist='/appointment-waitlist';
const offers=waitlist+'/offers';

test('real temporary appointment offer holds a published slot until the customer explicitly books',async({page,browser,baseURL,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const actionTimeout=10000;
  page.setDefaultTimeout(actionTimeout);
  page.setDefaultNavigationTimeout(actionTimeout);
  const apiContexts=[];
  const browserContexts=[];
  async function call(context,path,method='GET',headers={},data,expected=200){
    const response=await context.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0,timeout:actionTimeout});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  async function login(role){
    // Each API account has its own cookie jar as well as its own signed session reference.
    const api=await playwright.request.newContext();
    apiContexts.push(api);
    const challenge=await call(api,'/auth/register','POST',{},{
      channel:'email',identifier:'offer-'+role+'+'+randomUUID()+'@example.com',
    },202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:web,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0,timeout:actionTimeout});
    expect(signed.status()).toBe(200);
    const member=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
    return {api,cookie,auth:{...web,Cookie:cookie,'X-Winterfell-Session':member.session_id}};
  }
  const create=(account,path,data,headers=account.auth)=>
    call(account.api,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
  async function relay(target,account,publicApi){
    await target.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=await req.allHeaders(),url=new URL(req.url());
      const isPublic=['/api/v1/schedule/catalog','/api/v1'+waitlist+'/options'].includes(url.pathname);
      const headers=isPublic?{...web}:{...web,Cookie:account.cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const data=req.postDataBuffer();
      const response=await (isPublic?publicApi:account.api).fetch(backend+url.pathname+url.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0,timeout:actionTimeout});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
  }
  const dwell=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  try{
    const publicApi=await playwright.request.newContext();
    apiContexts.push(publicApi);
    const owner=await login('owner');
    const customer=await login('customer');
    const other=await login('other');
    const tenantName='Maple Studio (appointment offers)';
    const serviceName='Consultation';
    const tenant=await create(owner,'/tenants',{name:tenantName,slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create(owner,'/services',{name:serviceName,duration_min:30,capacity:1},scope);
    const professional=await create(owner,'/schedule/professionals',{name:'Demo professional',specialty:'Consultation'},scope);
    const branch=await create(owner,'/branches',{name:'Maple East',timezone:'UTC'},scope);
    const resource=await create(owner,'/resources',{branch_id:branch.id,name:'Private equipment',kind:'equipment'},scope);
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const starts=day+'T10:00:00.000Z';
    const slot=await create(owner,'/schedule/slots',{
      service_id:service.id,professional_id:professional.id,allocation:'appointment',
      published:true,buffer_min:0,starts_at:starts,branch_id:branch.id,resource_id:resource.id,
    },scope);
    expect(await create(customer,waitlist,{service_id:service.id,day})).toMatchObject({service_id:service.id,day,status:'waiting'});
    const catalog=()=>call(publicApi,'/schedule/catalog?tenant_id='+tenant.id+'&day='+day);
    const publicSlot=(await catalog()).find(entry=>entry.id===slot.id);
    expect(publicSlot).toMatchObject({branch_name:branch.name});
    expect(publicSlot).not.toHaveProperty('resource_id');
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([]);

    await relay(page,owner,publicApi);
    await page.goto('/operations?tab=waitlist');
    const staff=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
    if(demo)await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    await staff.scrollIntoViewIfNeeded();
    await staff.getByLabel('Offer appointment date (UTC)',{exact:true}).fill(day);
    await staff.getByRole('button',{name:'Load available slots'}).click();
    const slotPicker=staff.getByRole('combobox',{name:'Appointment slot',exact:true});
    await expect(slotPicker.locator('option[value="'+slot.id+'"]'),'seeded appointment option').toHaveCount(1,{timeout:actionTimeout});
    await slotPicker.selectOption({value:slot.id},{timeout:actionTimeout});
    await staff.getByRole('button',{name:'Preview next eligible offer'}).click();
    await expect(staff.getByText('An eligible applicant is currently available.',{exact:true})).toBeVisible();
    const [issued]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='POST'&&
        new URL(response.url()).pathname==='/api/v1'+waitlist+'/staff/offers',{timeout:actionTimeout}),
      staff.getByRole('button',{name:'Create temporary offer'}).click(),
    ]);
    expect(issued.status()).toBe(201);
    expect(issued.request().postDataJSON()).toEqual({slot_id:slot.id});
    const offer=await issued.json();
    expect(offer).toMatchObject({slot_id:slot.id,service_id:service.id,status:'offered',version:1,branch_name:branch.name});
    expect(offer).not.toHaveProperty('resource_id');
    expect(Date.parse(offer.expires_at)).toBeGreaterThan(Date.now());
    await expect(staff.getByText('Offer status: offered.',{exact:true})).toBeVisible();
    expect((await catalog()).map(entry=>entry.id)).not.toContain(slot.id);
    expect((await call(other.api,offers,'GET',other.auth)).items).toEqual([]);
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([]);
    if(demo)await dwell(7500);

    const customerContext=await browser.newContext({baseURL});
    browserContexts.push(customerContext);
    const customerPage=await customerContext.newPage();
    customerPage.setDefaultTimeout(actionTimeout);
    customerPage.setDefaultNavigationTimeout(actionTimeout);
    await relay(customerPage,customer,publicApi);
    await customerPage.goto('/book');
    if(demo)await customerPage.bringToFront();
    await customerPage.getByText('Appointment offers',{exact:true}).click();
    const card=customerPage.locator('article').filter({
      has:customerPage.getByRole('heading',{name:tenantName+' / '+serviceName,exact:true}),
    });
    await expect(card.getByText('Available to accept',{exact:true})).toBeVisible();
    await expect(card.getByText(/Offer expires:/)).toBeVisible();
    await expect(card.getByText(branch.name,{exact:true})).toBeVisible();
    await expect(card.getByText(resource.name)).toHaveCount(0);
    await card.getByRole('button',{name:'Review offer'}).click();
    await expect(card.getByRole('button',{name:'Confirm and book'})).toBeVisible();
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([]);
    if(demo)await dwell(7500);

    const [accepted]=await Promise.all([
      customerPage.waitForResponse(response=>response.request().method()==='POST'&&
        new URL(response.url()).pathname==='/api/v1'+offers+'/'+offer.id+'/accept',{timeout:actionTimeout}),
      card.getByRole('button',{name:'Confirm and book'}).click(),
    ]);
    expect(accepted.ok()).toBe(true);
    expect(accepted.request().postDataJSON()).toEqual({expected_version:offer.version});
    expect((await accepted.request().allHeaders())['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/i);
    const booking=await accepted.json();
    expect(booking).toMatchObject({status:'confirmed',slot:{id:slot.id,branch_name:branch.name}});
    expect(booking.slot).not.toHaveProperty('resource_id');
    const replay=await call(customer.api,offers+'/'+offer.id+'/accept','POST',{
      ...customer.auth,'Idempotency-Key':(await accepted.request().allHeaders())['idempotency-key'],
    },{expected_version:offer.version},201);
    expect(replay.id).toBe(booking.id);
    await expect(customerPage.getByText(/Appointment booked\. Your booking reference is WF-/)).toBeVisible();
    await expect(card.getByText('Accepted',{exact:true})).toBeVisible();
    await page.bringToFront();
    await staff.getByRole('button',{name:'Refresh offer status',exact:true}).click();
    await expect(staff.getByText('Offer status: accepted.',{exact:true})).toBeVisible();
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([
      expect.objectContaining({id:booking.id,status:'confirmed',slot:expect.objectContaining({id:slot.id})}),
    ]);
    expect((await catalog()).map(entry=>entry.id)).not.toContain(slot.id);
    if(demo)await dwell(7500);
  }finally{
    await Promise.all(browserContexts.map(context=>context.close()));
    await Promise.all(apiContexts.map(context=>context.dispose()));
  }
});
