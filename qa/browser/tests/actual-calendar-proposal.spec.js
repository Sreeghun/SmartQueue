import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real keyboard calendar proposal leaves the appointment untouched until customer acceptance',async({page,playwright},testInfo)=>{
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
    actor=owner;
    await page.goto('/operations?tab=calendar');
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    await calendar.getByRole('button',{name:'Day grid'}).click();
    await calendar.getByRole('button',{name:'Next day'}).click();
    await expect(calendar.getByRole('listitem')).toHaveCount(2);
    await calendar.getByLabel('Capacity').selectOption('walk_in');
    await expect(calendar.getByText('No matches for this capacity filter on this page.')).toBeVisible();
    expect(writePaths).toEqual([]);
    await calendar.getByRole('button',{name:'Show all intervals'}).click();
    await expect(calendar.getByRole('listitem')).toHaveCount(2);
    const source=calendar.getByRole('button',{name:/Select .*Consultation/});
    await expect(source).toBeVisible();
    await source.focus();
    await page.keyboard.press('Enter');
    await expect(source).toHaveAttribute('aria-pressed','true');
    const replacementChoice=calendar.getByRole('button',{name:'Review replacement'});
    await expect(replacementChoice).toHaveCount(1);
    await replacementChoice.focus();
    await page.keyboard.press('Enter');
    const dialog=page.getByRole('dialog',{name:'Propose a new time'});
    await expect(dialog.getByText('Calendar move', {exact:false})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(replacementChoice).toBeFocused();
    expect(writePaths).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    const send=dialog.getByRole('button',{name:'Send proposal to customer'});
    await expect(send).toBeDisabled();
    await dialog.getByRole('button',{name:'Review selection'}).click();
    await expect(send).toBeEnabled();
    expect(await call(customer.api,'/schedule/reschedule-proposals','GET',customer.auth)).toEqual([]);
    await page.screenshot({path:testInfo.outputPath('winterfell-calendar-move-review.png'),animations:'disabled'});
    expect(writePaths).toEqual([]);
    await send.click();
    const receipt=calendar.getByText('Proposal sent. The original booking stays confirmed until the customer accepts.',{exact:true});
    await expect(receipt).toBeFocused();
    expect(writePaths).toEqual(['/api/v1/schedule/reception-bookings/'+booking.id+'/proposals']);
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
