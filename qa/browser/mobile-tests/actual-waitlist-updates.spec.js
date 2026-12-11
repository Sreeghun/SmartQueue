import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';
const waitlist='/appointment-waitlist';

test('mobile Updates shows a real staff offer but reserves only after explicit acceptance',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const response=await api.fetch(base+path,{method,data,headers,maxRedirects:0});
      expect(response.status(),path).toBe(status);
      return response.json();
    }
    const email=label=>label+'+'+randomUUID()+'@example.com';
    const challenge=await call('/auth/register','POST',{channel:'email',identifier:email('offer-owner')},{},202);
    const owner=await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'});
    const create=(path,data,tenant)=>call(path,'POST',data,{Authorization:'Bearer '+owner.access_token,
      'Idempotency-Key':randomUUID(),...(tenant?{'X-Tenant-ID':tenant}:{} )},201);
    const tenant=await create('/tenants',{name:'Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1},tenant.id);
    const professional=await create('/schedule/professionals',{name:'Maple Stylist',specialty:'Consultation'},tenant.id);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slot=await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:day+'T08:00:00Z',allocation:'appointment',published:true},tenant.id);

    let customerToken;
    let smallHistoryPage=false;
    const historyReads=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      if(smallHistoryPage&&req.method()==='GET'&&url.pathname==='/api/v1'+waitlist){
        historyReads.push(url.searchParams.get('after'));
        url.searchParams.set('limit','1');
      }
      const reply=await api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(url.pathname.endsWith('/auth/verify-otp')&&reply.ok())customerToken=(await reply.json()).access_token;
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Notifications'}).click();
    await expect(page.getByRole('button',{name:'See appointment offers'})).toHaveCount(0);
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email('offer-customer'));
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    const headers={Authorization:'Bearer '+customerToken};
    await call(waitlist,'POST',{service_id:service.id,day},headers,201);
    const offer=await create(waitlist+'/staff/offers',{slot_id:slot.id},tenant.id);
    await page.setViewportSize({width:320,height:790});
    await page.addStyleTag({content:'html{font-size:150%}'});
    await page.getByRole('tab',{name:'Notifications'}).click();
    await page.getByRole('button',{name:'See appointment offers'}).click();
    await page.getByRole('button',{name:'Review offer for Consultation'}).click();
    expect(await call('/schedule/bookings','GET',undefined,headers)).toEqual([]);
    const confirm=page.getByRole('button',{name:'Confirm appointment for Consultation'});
    const box=await confirm.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(321);
    await confirm.click();
    await expect(page.getByText('Appointment confirmed. Check My Token for your booking.')).toBeVisible();
    expect(await call('/schedule/bookings','GET',undefined,headers)).toEqual([
      expect.objectContaining({status:'confirmed',slot:expect.objectContaining({id:slot.id})}),
    ]);
    expect((await call(waitlist+'/offers','GET',undefined,headers)).items).toEqual([
      expect.objectContaining({id:offer.id,status:'accepted'}),
    ]);
    await page.getByRole('tab',{name:'Notifications'}).click();
    await expect(page.getByRole('button',{name:'See appointment offers'})).toHaveCount(0);
    const later=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
    const historical=await call(waitlist,'POST',{service_id:service.id,day:later},headers,201);
    await call(waitlist+'/'+historical.id+'/cancel','PATCH',{expected_version:historical.version},headers);
    await page.getByRole('tab',{name:'Explore'}).click();
    const hide=page.getByRole('button',{name:'Hide appointment waitlist',exact:true});
    if(await hide.isVisible())await hide.click();
    smallHistoryPage=true;
    await page.getByRole('button',{name:'Open appointment waitlist',exact:true}).click();
    const older=page.getByRole('button',{name:'Load older waitlist entries',exact:true});
    await expect(page.getByText(/ · Cancelled$/)).toBeVisible();
    await expect(page.getByText(/ · Booked$/)).toHaveCount(0);
    await older.click();
    await expect(page.getByText(/ · Booked$/)).toBeVisible();
    await expect(older).toHaveCount(0);
    expect(historyReads).toEqual([null,historical.id]);

    // Joining via the mobile form creates only a waitlist entry; cancelling it does not touch bookings.
    smallHistoryPage=false;
    const joinDay=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
    const dateLabel=new Date(joinDay+'T12:00:00Z').toLocaleDateString('en-IN',{
      day:'numeric',month:'short',year:'numeric',timeZone:'UTC',
    });
    await page.getByRole('button',{name:'Maple Studio / Consultation',exact:true}).click();
    await page.getByRole('button',{name:dateLabel,exact:true}).click();
    await page.getByRole('button',{name:'Join waitlist',exact:true}).click();
    const cancel=page.getByRole('button',{name:'Cancel waitlist entry for Consultation on '+dateLabel,exact:true});
    await expect(cancel).toBeVisible();
    let current=(await call(waitlist,'GET',undefined,headers)).items.find(x=>x.day===joinDay);
    expect(current).toMatchObject({status:'waiting',service_id:service.id});
    await cancel.click();
    await expect(page.getByText(/Existing appointments are not cancelled/)).toBeVisible();
    expect((await call(waitlist,'GET',undefined,headers)).items.find(x=>x.day===joinDay)?.status).toBe('waiting');
    await page.getByRole('button',{name:'Confirm waitlist cancellation',exact:true}).click();
    await expect(page.getByText('Waitlist entry cancelled.',{exact:true})).toBeVisible();
    await expect(cancel).toHaveCount(0);
    current=(await call(waitlist,'GET',undefined,headers)).items.find(x=>x.day===joinDay);
    expect(current?.status).toBe('cancelled');
    const declinedDay=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
    const declinedSlot=await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:declinedDay+'T08:00:00Z',allocation:'appointment',published:true},tenant.id);
    await call(waitlist,'POST',{service_id:service.id,day:declinedDay},headers,201);
    const pendingDecline=await create(waitlist+'/staff/offers',{slot_id:declinedSlot.id},tenant.id);
    await page.getByRole('button',{name:'Refresh appointment offers',exact:true}).click();
    await page.getByRole('button',{name:'Decline offer for Consultation',exact:true}).click();
    await page.getByRole('button',{name:'Confirm decline for Consultation',exact:true}).click();
    await expect(page.getByText('Offer declined. No appointment was booked.',{exact:true})).toBeVisible();
    expect((await call(waitlist+'/offers','GET',undefined,headers)).items).toEqual(expect.arrayContaining([
      expect.objectContaining({id:pendingDecline.id,status:'declined',version:pendingDecline.version+1}),
    ]));
    expect(await call('/schedule/bookings','GET',undefined,headers)).toEqual([
      expect.objectContaining({status:'confirmed',slot:expect.objectContaining({id:slot.id})}),
    ]);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
