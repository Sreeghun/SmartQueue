import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real staff tracker blocks new appointments without mutating a booking',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires isolated loopback test API and PostgreSQL.');
  test.setTimeout(90000);
  const contexts=[];
  const auth=async()=>{
    const api=await playwright.request.newContext();
    contexts.push(api);
    const challenge=await call(api,'/auth/register','POST',{},{channel:'email',identifier:'incident-'+randomUUID()+'@example.com'},202);
    const reply=await api.post(base+'/auth/web/verify-otp',{headers:web,data:{challenge_id:challenge.challenge_id,code:'640625'}});
    expect(reply.status()).toBe(200);
    const session=await reply.json();
    const cookie=reply.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    return {api,headers:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
  };
  async function call(api,path,method,headers,data,expected){
    const response=await api.fetch(base+path,{method,headers,maxRedirects:0,...(data===undefined?{}:{data})});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  try{
    const owner=await auth(),client=await auth();
    const create=(path,data,headers=owner.headers,api=owner.api)=>call(api,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const tenant=await create('/tenants',{name:'Tracker QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const scope={...owner.headers,'X-Tenant-ID':tenant.id};
    const branch=await create('/branches',{name:'Sample Hanamkonda Branch',timezone:'Asia/Kolkata'},scope);
    const equipment=await create('/resources',{branch_id:branch.id,name:'Sample scanner',kind:'station'},scope);
    const professional=await create('/schedule/professionals',{name:'Sample specialist',specialty:'Consultation'},scope);
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1},scope);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const slot=await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,branch_id:branch.id,
      resource_id:equipment.id,starts_at:day+'T04:30:00Z',buffer_min:0,allocation:'appointment',published:true},scope);
    const spare=await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,branch_id:branch.id,resource_id:equipment.id,starts_at:day+'T05:00:00Z',buffer_min:0,allocation:'appointment',published:true},scope);
    const catalog=()=>call(client.api,'/schedule/catalog?tenant_id='+tenant.id+'&day='+day,'GET',{},undefined,200);
    expect((await catalog()).some(row=>row.id===spare.id)).toBe(true);
    const booked=await create('/schedule/bookings',{slot_id:slot.id},client.headers,client.api);
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,Cookie:owner.headers.Cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      if(request.method()!=='GET')writes.push({method:request.method(),path:url.pathname});
      const data=request.postDataBuffer();
      const reply=await owner.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:request.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/operations?tab=reservations');
    await page.getByText('Disruption tracker',{exact:true}).click();
    await page.getByLabel('Disruption reason').selectOption('equipment_failure');
    await page.getByRole('combobox',{name:'Branch',exact:true}).selectOption(branch.id);
    await page.getByRole('combobox',{name:'Equipment',exact:true}).selectOption(equipment.id);
    await page.getByLabel('Disruption start').fill(day+'T09:55');
    await page.getByLabel('Disruption end').fill(day+'T11:15');
    await page.getByLabel('Block new appointments during this disruption').check();
    await page.getByRole('button',{name:'Record disruption'}).click();
    await expect(page.getByText('Disruption recorded. New appointments are blocked for the affected times.')).toBeVisible();
    expect((await catalog()).some(row=>row.id===spare.id)).toBe(false);
    const blocked=await call(client.api,'/schedule/bookings','POST',{...client.headers,'Idempotency-Key':randomUUID()},{slot_id:spare.id},409);
    expect(blocked.code).toBe('SLOT_UNAVAILABLE');
    await expect(page.getByText(/Sample scanner/).filter({visible:true})).toHaveCount(1);
    await page.getByRole('button',{name:'View affected appointments'}).click();
    const panel=page.getByRole('region',{name:'Affected appointments'});
    await expect(panel.getByRole('listitem')).toHaveCount(1);
    const label='WF-'+String(booked.token_number).padStart(4,'0');
    await expect(panel.getByRole('listitem')).toContainText(new RegExp(label+'|'+booked.id));
    await page.locator('details').filter({has:page.getByText('Disruption tracker',{exact:true})})
      .screenshot({path:info.outputPath('winterfell-disruption-tracker.png'),animations:'disabled'});
    await page.getByRole('button',{name:'Mark resolved'}).click();
    await page.getByRole('button',{name:'Confirm resolution'}).click();
    await expect(page.getByText('Disruption marked resolved. No appointments changed.')).toBeVisible();
    expect((await catalog()).some(row=>row.id===spare.id)).toBe(true);
    expect(writes).toHaveLength(2);
    expect(writes.every(row=>row.method==='PUT'&&row.path.startsWith('/api/v1/schedule/disruptions/'))).toBe(true);
    const receipt=(await call(client.api,'/schedule/bookings','GET',client.headers,undefined,200)).find(row=>row.id===booked.id);
    expect(receipt.status).toBe('confirmed');
    expect(receipt.slot.id).toBe(slot.id);
    expect(await call(client.api,'/schedule/reschedule-proposals','GET',client.headers,undefined,200)).toEqual([]);
  }finally{await Promise.all(contexts.map(api=>api.dispose()));}
});
