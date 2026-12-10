import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const apiBase='http://127.0.0.1:8199/api/v1';

test('My Token cancels only the reviewed dependent visit, only after explicit confirmation',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60_000);
  const api=await playwright.request.newContext();
  try {
    async function call(path,method='GET',data,headers={},status=200){
      const response=await api.fetch(apiBase+path,{method,data,headers,maxRedirects:0});
      expect(response.status(),method+' '+path).toBe(status);
      return response.json();
    }
    const email=()=>randomUUID()+'@example.com';
    const auth=token=>({Authorization:'Bearer '+token});
    const challenge=await call('/auth/register','POST',{channel:'email',identifier:email()},{},202);
    const owner=auth((await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'})).access_token);
    const create=(path,data,by,tenant)=>call(path,'POST',data,{...by,'Idempotency-Key':randomUUID(),
      ...(tenant?{'X-Tenant-ID':tenant}:{})},201);
    const tenant=await create('/tenants',{name:'Cedar Cancellation Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'},owner);
    const service=await create('/services',{name:'Test consultation',duration_min:30,capacity:1},owner,tenant.id);
    const professional=await create('/schedule/professionals',{name:'Sample stylist',specialty:service.name},owner,tenant.id);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slotAt=hour=>create('/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:day+'T'+hour+':00:00Z',allocation:'appointment',published:true},owner,tenant.id);
    const dependentSlot=await slotAt('08');
    const otherSlot=await slotAt('09');

    let customer;
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      const path=url.pathname.slice('/api/v1'.length);
      if(path.startsWith('/schedule/')&&req.method()!=='GET')writes.push({path,method:req.method(),body:req.postDataJSON()});
      const reply=await api.fetch(apiBase+path+url.search,{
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
    const dependent=await create('/account/dependents',{name:'Sample dependent',confirm_authority:true},customer);
    const selected=await create('/schedule/bookings',{slot_id:dependentSlot.id,dependent_id:dependent.id},customer);
    const other=await create('/schedule/bookings',{slot_id:otherSlot.id},customer);
    const history=()=>call('/schedule/bookings','GET',undefined,customer);
    const statusOf=async id=>(await history()).find(item=>item.id===id)?.status;
    const reference='WF-'+String(selected.token_number).padStart(4,'0');

    await page.getByRole('tab',{name:'My Token'}).click();
    await page.getByRole('button',{name:'Refresh appointments',exact:true}).click();
    const close=page.getByRole('button',{name:'Keep appointment',exact:true});
    const confirm=page.getByRole('button',{name:'Confirm cancellation',exact:true});
    const cancel=page.getByRole('button',{name:'Cancel booking',exact:true});
    await expect(cancel).toHaveCount(2);
    // Upcoming records are sorted by their start; the first is the synthetic dependent visit.
    await cancel.first().click();
    await expect(page.getByText('Cancel this visit?',{exact:true})).toBeVisible();
    await expect(page.getByText(service.name+' · '+reference,{exact:true})).toBeVisible();
    await expect(page.getByText('Booked for Sample dependent',{exact:true})).toHaveCount(2);
    await expect(page.getByText(/1:30 pm · Asia\/Kolkata/i)).toHaveCount(2);
    await confirm.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('winterfell-mobile-cancellation-review.png'),animations:'disabled'});
    expect(writes).toEqual([]);
    expect(await statusOf(selected.id)).toBe('confirmed');

    await close.click();
    await expect(confirm).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await statusOf(selected.id)).toBe('confirmed');

    await cancel.first().click();
    await confirm.click();
    await expect(page.getByText('Appointment '+reference+' cancelled.',{exact:true})).toBeVisible();
    await expect.poll(()=>statusOf(selected.id)).toBe('cancelled');
    expect(await statusOf(other.id)).toBe('confirmed');
    await expect(cancel).toHaveCount(1);
    expect(writes).toEqual([{path:'/schedule/bookings/'+selected.id,method:'PATCH',
      body:{action:'cancel',expected_version:selected.version}}]);
  } finally {
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
