import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8188/api/v1';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

async function fixture(api,playwright){
  async function call(path,method='GET',headers={},data,status=200,client=api){
    const response=await client.fetch(base+path,{method,headers,data,maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(status);
    return response;
  }
  async function login(label){
    const auth=await playwright.request.newContext();
    try{
      const challenge=await (await call('/auth/register','POST',{},
        {channel:'email',identifier:label+'+'+randomUUID()+'@example.com'},202,auth)).json();
      const verified=await call('/auth/web/verify-otp','POST',origin,
        {challenge_id:challenge.challenge_id,code:'640625'},200,auth);
      const session=await verified.json(), cookie=verified.headers()['set-cookie']?.split(';',1)[0];
      expect(cookie).toMatch(/^__Host-wf_session=/);
      return {cookie,headers:{...origin,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
    }finally{await auth.dispose();}
  }
  const create=async(path,headers,data)=>(await call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201)).json();
  const owner=await login('recovered-owner'),customer=await login('recovered-customer');
  const tenant=await create('/tenants',owner.headers,{name:'Maple Test Studio',slug:'qa-'+randomUUID(),
    category:'salon',timezone:'UTC'});
  const scope={...owner.headers,'X-Tenant-ID':tenant.id};
  const service=await create('/services',scope,{name:'Consultation',duration_min:30,capacity:1});
  const professional=await create('/schedule/professionals',scope,{name:'Sample stylist',specialty:'Consultation'});
  const ids={service_id:service.id,professional_id:professional.id};
  return {call,owner,customer,scope,ids,create};
}

async function relay(page,api,actor,target,records){
  await page.route('**/api/v1/**',async route=>{
    const r=route.request(),url=new URL(r.url()),headers={...origin,Cookie:actor.cookie};
    const seen=await r.allHeaders();
    for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key'])
      if(seen[field])headers[field]=seen[field];
    const path=url.pathname.slice('/api/v1'.length);
    const res=await api.fetch(base+path+url.search,{method:r.method(),headers,
      data:r.postDataBuffer()??undefined,maxRedirects:0});
    if(path===target&&r.method()==='POST'){
      records.push(r.postDataJSON());
      expect(res.status()).toBe(200);
      if(records.length===1)return route.fulfill({status:503,json:{message:'Response was lost after saving'}});
    }
    await route.fulfill({status:res.status(),contentType:'application/json',body:await res.body()});
  });
}

test('completed customer rating is recovered after a lost response and not saved again',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(50_000);
  const api=await playwright.request.newContext();
  try{
    const {call,customer,scope,ids,create}=await fixture(api,playwright);
    const start=Date.now()+6000;
    const slot=await create('/schedule/slots',scope,{...ids,allocation:'appointment',buffer_min:0,
      starts_at:new Date(start).toISOString(),published:true});
    const booking=await create('/schedule/bookings',customer.headers,{slot_id:slot.id});
    const reception='/schedule/reception-bookings/'+booking.id;
    const enrolled=await (await call(reception,'PATCH',scope,{action:'check_in',expected_version:booking.version})).json();
    await delay(Math.max(start-Date.now()+300,0));
    const serving=await (await call(reception,'PATCH',scope,{action:'start',expected_version:enrolled.version})).json();
    const completed=await (await call(reception,'PATCH',scope,{action:'complete',expected_version:serving.version})).json();
    expect(completed.status).toBe('completed');
    const target='/account/ratings/'+booking.id,writes=[];
    await relay(page,api,customer,target,writes);
    await page.goto('/book#my-bookings');
    await page.getByText('Past appointments (1)',{exact:true}).click();
    const stars=page.getByLabel('Rate completed visit');
    await stars.selectOption('4');
    const save=page.getByRole('button',{name:'Save rating',exact:true});
    await save.click();
    const check=page.getByRole('button',{name:'Check rating again',exact:true});
    await expect(check).toBeVisible();
    await expect(save).toHaveCount(0);
    await check.click();
    await expect(stars).toHaveValue('4');
    await expect(save).toBeDisabled();
    expect(writes).toEqual([{stars:4}]);
    expect(await (await call(target,'GET',customer.headers)).json()).toEqual({stars:4});
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});

test('stopping a rolling rule is recovered without changing a real existing booking',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const api=await playwright.request.newContext();
  try{
    const {call,owner,customer,scope,ids,create}=await fixture(api,playwright);
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const rule=await create('/schedule/recurring',scope,{...ids,first_date:day,opens:'09:00',closes:'12:00',
      weekdays:[0,1,2,3,4,5,6],horizon_days:7,buffer_min:0,walk_in_every:0});
    const snapshot=async()=> (await call('/schedule/slots?day='+day,'GET',scope)).json();
    const before=await snapshot();
    expect(before.length).toBeGreaterThan(1);
    const booking=await create('/schedule/bookings',customer.headers,{slot_id:before[0].id});
    const target='/schedule/recurring/'+rule.id+'/stop',writes=[];
    await relay(page,api,owner,target,writes);
    await page.goto('/operations?tab=rolling-schedules');
    const studio=page.locator('#recurring-schedule');
    const stop=studio.getByRole('button',{name:'Stop generation',exact:true});
    await stop.click();
    const review=studio.getByRole('region',{name:'Review generation change'});
    await expect(review.getByRole('button',{name:'Keep current rule'})).toBeFocused();
    expect(writes).toHaveLength(0);
    await review.getByRole('button',{name:'Confirm stop',exact:true}).click();
    await expect(studio.getByRole('alert').filter({hasText:'Could not confirm the change'})).toBeVisible();
    await expect(stop).toBeDisabled();
    const check=studio.getByRole('button',{name:/refresh rules|check|retry/i});
    await check.click();
    await expect(studio.getByRole('button',{name:'Resume generation',exact:true})).toBeVisible();
    expect(writes).toHaveLength(1);
    expect((await snapshot()).map(row=>row.id)).toEqual(before.map(row=>row.id));
    const bookings=await (await call('/schedule/bookings','GET',customer.headers)).json();
    expect(bookings.find(row=>row.id===booking.id)?.status).toBe('confirmed');
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
