import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

for(const entry of ["reservations","calendar"]){
test('real '+entry+' proposal moves the booking only after customer consent',async({page,playwright},testInfo)=>{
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
    const customerBookings=()=>call(customer.api,'/schedule/bookings','GET',customer.auth);
    let actor=owner;
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,Cookie:actor.cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=request.postDataBuffer();
      const reply=await actor.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:request.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/operations?tab='+entry);
    if(entry==="calendar"){
      const calendar=page.getByRole('region',{name:'Appointment calendar'});
      await calendar.getByRole('button',{name:'Day grid'}).click();
      await calendar.getByRole('button',{name:'Next day'}).click();
      const source=calendar.getByRole('button',{name:/Select .*Consultation/});
      await source.click();
      await calendar.getByRole('button',{name:'Review replacement'}).click();
    }else await page.getByRole('button',{name:'Propose a new time'}).click();
    const dialog=page.getByRole('dialog',{name:'Propose a new time'});
    if(entry==="calendar"){
      await expect(dialog.getByText(/Calendar move/)).toBeVisible();
      await expect(dialog.getByRole('button',{name:/QA stylist/})).toHaveAttribute('aria-pressed','true');
    }else await dialog.getByRole('button',{name:/QA stylist/}).click();
    const send=dialog.getByRole('button',{name:'Send proposal to customer'});
    await expect(send).toBeDisabled();
    await dialog.getByRole('button',{name:'Review selection'}).click();
    await expect(send).toBeEnabled();
    expect(await call(customer.api,'/schedule/reschedule-proposals','GET',customer.auth)).toEqual([]);
    await page.screenshot({path:testInfo.outputPath(entry+'-proposal.png'),animations:'disabled'});
    await send.click();
    await expect(page.getByText('The original booking stays confirmed until the customer accepts.',{exact:false})).toBeVisible();
    expect((await customerBookings()).find(x=>x.id===booking.id)?.status).toBe('confirmed');
    actor=customer;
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
}
