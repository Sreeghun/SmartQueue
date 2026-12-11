import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base="http://127.0.0.1:"+(process.env.SMARTQUEUE_BOOKING_CONFLICT_API_PORT??"8188")+"/api/v1";
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('competing customer gets the server slot, original sheet can explicitly choose a different time',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60000);
  const apis=[];
  async function call(api,path,method='GET',headers={},data,expected=200){
    const res=await api.fetch(base+path,{method,headers,maxRedirects:0,...(data===undefined?{}:{data})});
    expect(res.status(),method+' '+path).toBe(expected);
    return expected===204?undefined:res.json();
  }
  async function login(){
    const api=await playwright.request.newContext();apis.push(api);
    const challenge=await call(api,'/auth/register','POST',{},
      {channel:'email',identifier:'dependent-qa+'+randomUUID()+'@example.com'},202);
    const response=await api.post(base+'/auth/web/verify-otp',{headers:web,data:{challenge_id:challenge.challenge_id,code:'640625'}});
    expect(response.status()).toBe(200);
    const session=await response.json();
    const cookie=response.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    return {api,cookie,auth:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
  }
  try{
    const owner=await login(), customer=await login(), competitor=await login();
    const create=(actor,path,data,headers=actor.auth)=>call(actor.api,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const run=randomUUID().slice(0,8);
    const name='Maple Studio '+run;
    const serviceName='Consultation '+run;
    const tenant=await create(owner,'/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create(owner,'/services',{name:serviceName,duration_min:30,capacity:1},scope);
    const stylist=await create(owner,'/schedule/professionals',{name:'Maple Stylist',specialty:'Consultation'},scope);
    const visitDay=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const start=visitDay+"T10:00:00Z";
    const slot=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:stylist.id,starts_at:start,
      buffer_min:0,allocation:'appointment',published:true},scope);


    const secondPerson=await create(owner,'/schedule/professionals',{name:'Alternate Stylist',specialty:'Consultation'},scope);
    const alternative=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:secondPerson.id,starts_at:visitDay+"T11:00:00Z",
      buffer_min:0,allocation:'appointment',published:true},scope);
    const attempted=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(), observed=await req.allHeaders(), url=new URL(req.url());
      const headers={...web,Cookie:customer.cookie};
      for(const field of ['content-type','x-winterfell-session','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=req.postDataBuffer();
      if(url.pathname.endsWith('/schedule/bookings')&&req.method()==='POST'){
        attempted.push(req.postDataJSON().slot_id);
        if(attempted.length===1)await create(competitor,'/schedule/bookings',{slot_id:slot.id});
      }
      const response=await customer.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:req.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });

    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/book');
    const targetBusiness=page.locator('article').filter({has:page.getByRole('heading',{name,exact:true})});
    await targetBusiness.getByRole('button',{name:'Explore availability',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    const confirm=dialog.getByRole('button',{name:'Confirm appointment'});
    await dialog.getByRole('button',{name:/^10:00.*Maple Stylist.*Consultation/}).click();
    await confirm.click();
    await expect(dialog.getByRole('alert').filter({hasText:'No appointment was booked.'})).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([]);
    expect((await call(competitor.api,'/schedule/bookings','GET',competitor.auth)).map(row=>row.slot.id)).toEqual([slot.id]);
    await dialog.getByRole('button',{name:/^11:00.*Alternate Stylist.*Consultation/}).click();
    await confirm.click();
    await expect(dialog).not.toBeVisible();
    expect((await call(customer.api,'/schedule/bookings','GET',customer.auth)).map(row=>row.slot.id)).toEqual([alternative.id]);
    expect(attempted).toEqual([slot.id,alternative.id]);
  }finally{await page.unrouteAll({behavior:'wait'});await Promise.all(apis.map(api=>api.dispose()));}
});
