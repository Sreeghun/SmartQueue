import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test.use({timezoneId:'America/Los_Angeles',trace:'off',screenshot:'off',video:'off'});
test('real booking waits for explicit finish-by consent',async({page,playwright},testInfo)=>{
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
      {channel:'email',identifier:'finish-by-qa+'+randomUUID()+'@example.com'},202);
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
    const run=randomUUID().slice(0,8);
    const name='Sample Hanamkonda Studio '+run;
    const serviceName='Consultation '+run;
    const tenant=await create(owner,'/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create(owner,'/services',{name:serviceName,duration_min:30,capacity:1},scope);
    const stylist=await create(owner,'/schedule/professionals',{name:'Sample Stylist',specialty:'Consultation'},scope);
    const start=new Date(Math.ceil((Date.now()+86400000)/3600000)*3600000).toISOString();
    const slot=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:stylist.id,starts_at:start,
      buffer_min:10,allocation:'appointment',published:true},scope);


    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(), observed=await req.allHeaders(), url=new URL(req.url());
      const headers={...web,Cookie:customer.cookie};
      for(const field of ['content-type','x-winterfell-session','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=req.postDataBuffer();
      if(url.pathname==="/api/v1/schedule/bookings"&&req.method()==="POST")writes.push(req.postDataJSON());
      const response=await customer.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:req.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
    await page.goto('/book');
    await page.getByRole('textbox',{name:'Search by service'}).fill(serviceName);
    await page.getByRole('button',{name:'Find service'}).click();
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    await card.getByRole('button',{name:'Explore availability'}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    await dialog.getByRole('button',{name:new RegExp('Sample Stylist.*'+serviceName)}).click();
    const confirm=dialog.getByRole('button',{name:'Confirm appointment'});
    const risk=dialog.getByRole('checkbox',{name:/I accept the risk/});
    const localClock=(offset)=>new Date(Date.parse(start)+(330+offset)*60000).toISOString().slice(0,16);
    const deadline=dialog.getByLabel(/Optional finish-by deadline/);
    await deadline.fill(localClock(20));
    await expect(dialog.getByText(/Deadline at risk/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    await risk.check();
    await expect(confirm).toBeEnabled();
    await page.screenshot({path:testInfo.outputPath('business-local-finish-by.png'),animations:'disabled'});
    // The changed deadline still carries risk, but the earlier acknowledgement no longer applies.
    await deadline.fill(localClock(35));
    await expect(dialog.getByText(/Deadline tight/)).toBeVisible();
    await expect(risk).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    expect(writes).toEqual([]);
    expect(await call(customer.api,'/schedule/bookings','GET',customer.auth)).toEqual([]);
    await risk.check();
    await confirm.click();
    await expect(page.getByText('Booking confirmed. Your appointment is now in My bookings.',{exact:true})).toBeVisible();
    expect(writes).toHaveLength(1);
    const expectedDeadline=new Date(Date.parse(start)+35*60000).toISOString();
    expect(writes[0]).toEqual({slot_id:slot.id,deadline:expectedDeadline,accept_risk:true});
    const bookings=await call(customer.api,'/schedule/bookings','GET',customer.auth);
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({status:'confirmed',slot:{id:slot.id},risk:'tight'});
    expect(Date.parse(bookings[0].deadline)).toBe(Date.parse(expectedDeadline));
    expect(Date.parse(bookings[0].slot.starts_at)).toBe(Date.parse(start));
    expect(Date.parse(bookings[0].slot.estimated_finish)).toBe(Date.parse(start)+30*60000);
    expect(Date.parse(bookings[0].slot.upper_finish)).toBe(Date.parse(start)+40*60000);
  }finally{await Promise.all(apis.map(api=>api.dispose()));}
});