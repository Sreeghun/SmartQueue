import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real staff proposal moves the booking only after customer consent',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60000);
  const apis=[];
  async function call(api,path,method='GET',headers={},data,expected=200){
    const response=await api.fetch(base+path,{method,headers,maxRedirects:0,...(data===undefined?{}:{data})});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  async function login(){
    const api=await playwright.request.newContext();apis.push(api);
    const challenge=await call(api,'/auth/register','POST',{},{
      channel:'email',identifier:'reschedule-qa+'+randomUUID()+'@example.com',
    },202);
    const response=await api.post(base+'/auth/web/verify-otp',{headers:web,data:{challenge_id:challenge.challenge_id,code:'640625'}});
    expect(response.status()).toBe(200);
    const session=await response.json();
    const cookie=response.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    return {api,cookie,auth:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
  }
  try{
    const owner=await login(), customer=await login();
    const create=(actor,path,data,headers=actor.auth)=>call(actor.api,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const tenant=await create(owner,'/tenants',{name:'Consent QA Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create(owner,'/services',{name:'Consultation',duration_min:30,capacity:1},scope);
    const professional=await create(owner,'/schedule/professionals',{name:'QA stylist',specialty:'Consultation'},scope);
    const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const slot=hour=>create(owner,'/schedule/slots',{service_id:service.id,professional_id:professional.id,
      starts_at:date+'T'+hour+':00:00.000Z',buffer_min:0,allocation:'appointment',published:true},scope);
    const current=await slot('10'), replacement=await slot('11');
    const booking=await create(customer,'/schedule/bookings',{slot_id:current.id});
    const proposal=await create(owner,'/schedule/reception-bookings/'+booking.id+'/proposals',{
      slot_id:replacement.id,expected_version:booking.version,
    },scope);
    expect(proposal.status).toBe('pending');
    const customerBookings=()=>call(customer.api,'/schedule/bookings','GET',customer.auth);
    expect((await customerBookings()).find(x=>x.id===booking.id)?.status).toBe('confirmed');
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,Cookie:customer.cookie};
      for(const field of ['content-type','x-winterfell-session','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=request.postDataBuffer();
      const reply=await customer.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:request.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/book');
    const section=page.getByRole('region',{name:'Proposed appointment changes'});
    await section.getByRole('button',{name:'Review proposed time'}).click();
    expect((await customerBookings()).find(x=>x.id===booking.id)?.status).toBe('confirmed');
    await section.getByRole('button',{name:'Accept new time'}).click();
    await expect(section.getByRole('status')).toContainText('Appointment changed. Your new reference is');
    const after=await customerBookings();
    expect(after.find(x=>x.id===booking.id)?.status).toBe('cancelled');
    expect(after.filter(x=>x.status==='confirmed').map(x=>x.slot.id)).toEqual([replacement.id]);
  }finally{await Promise.all(apis.map(api=>api.dispose()));}
});
