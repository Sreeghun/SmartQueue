import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real guest profile context and staff recovery preserve explicit customer consent',async({page,playwright},testInfo)=>{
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
    const otherProfessional=await create(owner,'/schedule/professionals',{name:'Recovery stylist',specialty:'Consultation'},scope);
    const branch=await create(owner,'/branches',{name:'Context branch',timezone:'Asia/Kolkata'},scope);
    const date=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const slot=(hour,person)=>create(owner,'/schedule/slots',{service_id:service.id,professional_id:person.id,branch_id:branch.id,
      starts_at:date+'T'+hour+':00:00.000Z',buffer_min:0,allocation:'appointment',published:true},scope);
    const current=await slot('10',professional), replacement=await slot('11',otherProfessional);
    const booking=await create(customer,'/schedule/bookings',{slot_id:current.id});
    const customerBookings=()=>call(customer.api,'/schedule/bookings','GET',customer.auth);
    const guest=await playwright.request.newContext();apis.push(guest);let actor=null;const writePaths=[];
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,...(actor?{Cookie:actor.cookie}:{})};if(request.method()!=='GET')writePaths.push(url.pathname);
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=request.postDataBuffer();
      const reply=await (actor?.api??guest).fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:request.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.setViewportSize({width:320,height:790});
    await page.emulateMedia({reducedMotion:'reduce'});
    const appointment=page.getByRole('dialog',{name:'Book your visit'});
    for(const path of ['/business/'+tenant.id,
      '/business/'+tenant.id+'/professionals/'+otherProfessional.id,
      '/business/'+tenant.id+'/branches/'+Buffer.from(branch.name).toString('hex')]){
      await page.goto(path);
      await page.addStyleTag({content:'html{font-size:150%}'});
      const link=page.getByRole('link',{name:'Go to appointment booking'});
      await expect(link).toHaveAttribute('href',new RegExp('/book\\?business='+tenant.id+'&day='+date));
      const box=await link.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(321);
      await link.click();
      await expect(appointment.getByRole('button',{name:/^11:00.*Recovery stylist.*Consultation/})).toHaveAttribute('aria-pressed','false');
    }
    expect(writePaths).toEqual([]);
    actor=owner;
    await page.goto('/operations?tab=reservations');
    await page.getByRole('button',{name:'Find recovery options'}).click();
    const options=page.getByRole('dialog',{name:'Recovery options'});
    await options.getByLabel('Reason for recovery').selectOption('staff_absence');
    await options.getByRole('button',{name:'Check alternatives'}).click();
    await options.getByRole('button',{name:'Review as proposal'}).click();
    const dialog=page.getByRole('dialog',{name:'Propose a new time'});
    await page.addStyleTag({content:'html{font-size:150%}'});
    await dialog.getByRole('button',{name:/Recovery stylist/}).click();
    const send=dialog.getByRole('button',{name:'Send proposal to customer'});
    await expect(send).toBeDisabled();
    const review=dialog.getByRole('button',{name:'Review selection'});
    const bounds=await review.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(321);
    await review.press('Enter');
    await expect(send).toBeEnabled();
    const sendBounds=await send.boundingBox();
    expect(sendBounds.x).toBeGreaterThanOrEqual(0);
    expect(sendBounds.x+sendBounds.width).toBeLessThanOrEqual(321);
    await send.click({trial:true});
    expect(await call(customer.api,'/schedule/reschedule-proposals','GET',customer.auth)).toEqual([]);
    await page.screenshot({path:testInfo.outputPath('calendar-proposal.png'),animations:'disabled'});
    expect(writePaths).toEqual([]);
    await send.click();
    await expect(page.getByText('The original booking stays confirmed until the customer accepts.',{exact:false})).toBeVisible();
    expect((await customerBookings()).find(x=>x.id===booking.id)?.status).toBe('confirmed');
    const catalog=await call(guest,'/schedule/catalog?tenant_id='+tenant.id+'&day='+date);
    expect(catalog.find(row=>row.id===replacement.id)?.available).toBe(true);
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
