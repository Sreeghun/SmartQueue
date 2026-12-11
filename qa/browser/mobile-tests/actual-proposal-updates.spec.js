import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';
const endpoint='/schedule/reschedule-proposals';
const alertName='Review appointment change';

test('mobile Updates finds a new real proposal without moving the original visit',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60_000);
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const response=await api.fetch(base+path,{method,data,headers,maxRedirects:0});
      expect(response.status(),path).toBe(status);
      return response.json();
    }
    const email=label=>label+'+'+randomUUID()+'@example.com';
    const authorization=token=>({Authorization:'Bearer '+token});
    async function account(label){
      const challenge=await call('/auth/register','POST',{channel:'email',identifier:email(label)},{},202);
      return authorization((await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'})).access_token);
    }
    const create=(auth,path,data,tenant)=>call(path,'POST',data,{...auth,
      'Idempotency-Key':randomUUID(),...(tenant?{'X-Tenant-ID':tenant}:{})},201);
    const owner=await account('proposal-owner');
    const outsider=await account('proposal-outsider');
    const tenant=await create(owner,'/tenants',{name:'Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const service=await create(owner,'/services',{name:'Consultation',duration_min:30,capacity:1},tenant.id);
    const professional=await create(owner,'/schedule/professionals',{name:'Maple Stylist',specialty:'Consultation'},tenant.id);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slot=hour=>create(owner,'/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:day+'T'+hour+':00:00Z',allocation:'appointment',published:true},tenant.id);
    const original=await slot('08'),replacement=await slot('10'),alternate=await slot('12');

    await page.clock.install();
    let customer;
    let proposalReads=0;
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      const path=url.pathname.slice('/api/v1'.length);
      if(path===endpoint)proposalReads++;
      if(path.startsWith(endpoint+'/'))writes.push(req.method());
      const reply=await api.fetch(base+path+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(path==='/auth/verify-otp'&&reply.ok())customer=authorization((await reply.json()).access_token);
      if(path.endsWith('/decline')&&reply.ok())return route.abort();
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Notifications'}).click();
    await expect(page.getByRole('button',{name:alertName})).toHaveCount(0);
    expect(proposalReads).toBe(0);
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email('proposal-customer'));
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    const booking=await create(customer,'/schedule/bookings',{slot_id:original.id});
    const bookings=()=>call('/schedule/bookings','GET',undefined,customer);
    await page.getByRole('tab',{name:'Notifications'}).click();
    await expect.poll(()=>proposalReads).toBe(1);
    await expect(page.getByRole('button',{name:alertName})).toHaveCount(0);
    const proposal=await create(owner,'/schedule/reception-bookings/'+booking.id+'/proposals',
      {slot_id:replacement.id,expected_version:booking.version},tenant.id);
    expect(await call(endpoint,'GET',undefined,outsider)).toEqual([]);
    await page.clock.fastForward(21_000);
    await expect(page.getByRole('button',{name:alertName})).toBeVisible();
    await page.screenshot({path:info.outputPath('winterfell-mobile-proposal-update.png'),animations:'disabled'});
    await page.getByRole('button',{name:alertName}).click();
    const review=page.getByRole('button',{name:'Review proposed time',exact:true});
    const back=page.getByRole('button',{name:'Back without changing appointment',exact:true});
    await review.press('Enter');
    await expect(back).toBeFocused();
    await back.press('Enter');
    await expect(review).toBeFocused();
    await expect(page.getByRole('button',{name:'Accept new time',exact:true})).toHaveCount(0);
    expect(writes).toEqual([]);
    expect((await bookings()).filter(x=>x.status==='confirmed').map(x=>x.slot.id)).toEqual([original.id]);
    await review.press('Enter');
    await page.getByRole('button',{name:'Accept new time'}).click();
    await expect(page.getByText(/Appointment changed. Your new reference is/)).toBeVisible();
    expect(writes).toEqual(['POST']);
    expect((await bookings()).filter(x=>x.status==='confirmed').map(x=>x.slot.id)).toEqual([replacement.id]);
    const readsBefore=proposalReads;
    await page.getByRole('tab',{name:'Notifications'}).click();
    await expect.poll(()=>proposalReads).toBeGreaterThan(readsBefore);
    await expect(page.getByRole('button',{name:alertName})).toHaveCount(0);
    expect((await call(endpoint,'GET',undefined,customer)).find(x=>x.id===proposal.id)?.status).toBe('accepted');
    const [current]= (await bookings()).filter(x=>x.status==='confirmed');
    const declineProposal=await create(owner,'/schedule/reception-bookings/'+current.id+'/proposals',
      {slot_id:alternate.id,expected_version:current.version},tenant.id);
    await page.getByRole('tab',{name:'My Token'}).click();
    await page.getByRole('button',{name:'Decline and keep current appointment',exact:true}).click();
    await expect(page.getByText(/Could not confirm the decline/)).toBeVisible();
    expect(writes).toEqual(['POST','POST']);
    await page.getByRole('button',{name:'Check proposal status',exact:true}).click();
    await expect(page.getByText('Proposal declined. This decision did not move your appointment.')).toBeVisible();
    expect((await call(endpoint,'GET',undefined,customer)).find(x=>x.id===declineProposal.id)?.status).toBe('declined');
    expect((await bookings()).filter(x=>x.status==='confirmed').map(x=>x.slot.id)).toEqual([replacement.id]);
    expect(writes).toEqual(['POST','POST']);
    await page.getByRole('tab',{name:'Home'}).click();
    const hiddenReads=proposalReads;
    await page.clock.fastForward(60_000);
    expect(proposalReads).toBe(hiddenReads);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
