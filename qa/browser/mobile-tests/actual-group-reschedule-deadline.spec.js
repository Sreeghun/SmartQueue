import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';
const groups='/schedule/booking-groups';

test('mobile group rescheduling changes the finish-by only after real consent',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60_000);
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const response=await api.fetch(base+path,{method,data,headers,maxRedirects:0});
      expect(response.status(),path).toBe(status);
      return response.json();
    }
    const email=()=>randomUUID()+'@example.com';
    const auth=token=>({Authorization:'Bearer '+token});
    const challenge=await call('/auth/register','POST',{channel:'email',identifier:email()},{},202);
    const owner=auth((await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'})).access_token);
    const create=(path,data,by,tenant)=>call(path,'POST',data,{...by,'Idempotency-Key':randomUUID(),
      ...(tenant?{'X-Tenant-ID':tenant}:{})},201);
    const tenant=await create('/tenants',{name:'Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'},owner);
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1},owner,tenant.id);
    const professional=await create('/schedule/professionals',{name:'Maple Stylist',specialty:'Consultation'},owner,tenant.id);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slots=[];
    for(const hour of ['08','09','10','11']) slots.push(await create('/schedule/slots',{
      service_id:service.id,professional_id:professional.id,starts_at:day+'T'+hour+':00:00Z',allocation:'appointment',published:true,
    },owner,tenant.id));

    let customer;
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      const path=url.pathname.slice('/api/v1'.length);
      if(path.endsWith('/reschedule'))writes.push(req.postDataJSON());
      const reply=await api.fetch(base+path+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(path==='/auth/verify-otp'&&reply.ok())customer=auth((await reply.json()).access_token);
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email());
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    const initial=await create(groups,{items:slots.slice(0,2).map(slot=>({slot_id:slot.id})),deadline:day+'T10:00:00Z'},customer);
    const receipt=()=>call(groups+'/'+initial.id,'GET',undefined,customer);
    await page.getByRole('tab',{name:'My Token'}).click();
    await page.getByRole('button',{name:/View receipt for Maple Studio/}).click();
    await page.getByRole('button',{name:'Reschedule entire group'}).click();
    await page.getByRole('button',{name:/Appointment 1: .*3:30 pm.*Maple Stylist/i}).click();
    await page.getByRole('button',{name:/Appointment 2: .*4:30 pm.*Maple Stylist/i}).click();
    await page.getByRole('button',{name:'Set a new finish-by time'}).click();
    await page.getByLabel('New group finish-by date').fill(day);
    await page.getByLabel('New group finish-by time').fill('16:50');
    await page.getByRole('button',{name:'Review replacement appointments'}).click();
    await expect(page.getByRole('heading',{name:'Review the whole group'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Confirm group reschedule'})).toBeDisabled();
    expect((await receipt()).deadline).toBe(initial.deadline);
    expect(writes).toEqual([]);
    await page.getByRole('button',{name:'Accept estimated deadline risk'}).click();
    await page.getByLabel('New group finish-by time').fill('16:55');
    await expect(page.getByRole('heading',{name:'Review the whole group'})).toHaveCount(0);
    await page.getByRole('button',{name:'Review replacement appointments'}).click();
    await page.getByRole('button',{name:'I agree to change every appointment'}).click();
    await expect(page.getByRole('button',{name:'Confirm group reschedule'})).toBeDisabled();
    await page.getByRole('heading',{name:'Review the whole group'}).scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('winterfell-mobile-group-reschedule-finish-by.png'),animations:'disabled'});
    await page.getByRole('button',{name:'Accept estimated deadline risk'}).click();
    await page.getByRole('button',{name:'I agree to change every appointment'}).click();
    await page.getByRole('button',{name:'Confirm group reschedule'}).click();
    await expect.poll(async()=>(await receipt()).items.map(item=>item.slot.id)).toEqual(slots.slice(2).map(slot=>slot.id));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({deadline:day+'T11:25:00.000Z',accept_risk:true});
    expect(Date.parse((await receipt()).deadline)).toBe(Date.parse(day+'T11:25:00Z'));
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
