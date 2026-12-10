import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const port=process.env.SMARTQUEUE_GROUP_TEST_API_PORT??'8199';
const apiBase='http://127.0.0.1:'+port+'/api/v1';

test('My Token cancels the entire reviewed group without cancelling a separate appointment',async({page,playwright})=>{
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
    const groupSlots=[await slotAt('08'),await slotAt('09')];
    const otherSlot=await slotAt('10');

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
    await page.setViewportSize({width:320,height:760});
    await page.goto('/');
    await page.addStyleTag({content:"html{font-size:200%} button[role=button] > div{font-size:1rem!important}"});
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email());
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    const groups='/schedule/booking-groups';
    const booked=await create(groups,{items:groupSlots.map(slot=>({slot_id:slot.id}))},customer);
    const other=await create('/schedule/bookings',{slot_id:otherSlot.id},customer);
    const groupPath=groups+'/'+booked.id;
    const payload={members:booked.items.map(item=>({booking_id:item.id,expected_version:item.version}))};
    const receipt=()=>call(groupPath,'GET',undefined,customer);
    const groupStatuses=async()=>(await receipt()).items.map(item=>item.status);
    const ownHistory=()=>call('/schedule/bookings','GET',undefined,customer);

    await page.getByRole('tab',{name:'My Token'}).click();
    const open=page.getByRole('button',{name:/^View receipt for Cedar Cancellation Studio/});
    await open.click();
    const cancel=page.getByRole('button',{name:'Cancel entire group',exact:true});
    const keep=page.getByRole('button',{name:'Keep appointments',exact:true});
    const confirm=page.getByRole('button',{name:'Confirm group cancellation',exact:true});
    for(const width of [320,390]){
      await page.setViewportSize({width,height:760});
      await cancel.focus();
      await page.keyboard.press('Enter');
      await expect(keep).toBeFocused();
      await expect(page.getByText('Cancel all 2 appointments? This releases every time in the group.',{exact:true})).toBeVisible();
      await expect(confirm).toBeVisible();
      expect(writes).toEqual([]);
      expect(await groupStatuses()).toEqual(['confirmed','confirmed']);

      await page.keyboard.press('Enter');
      await expect(cancel).toBeFocused();
      await expect(confirm).toHaveCount(0);
      expect(writes).toEqual([]);
      expect(await groupStatuses()).toEqual(['confirmed','confirmed']);
    }

    await cancel.click();
    await confirm.click();
    await expect.poll(groupStatuses).toEqual(['cancelled','cancelled']);
    await expect(cancel).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    const after=await ownHistory();
    expect(booked.items.map(item=>after.find(row=>row.id===item.id)?.status)).toEqual(['cancelled','cancelled']);
    expect(after.find(row=>row.id===other.id)).toMatchObject({status:'confirmed',version:other.version,slot:{id:otherSlot.id}});
    expect(writes).toEqual([{path:groupPath+'/cancel',method:'POST',body:payload}]);
  } finally {
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
