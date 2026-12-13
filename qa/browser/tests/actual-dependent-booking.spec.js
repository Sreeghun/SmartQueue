import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:'+(process.env.SMARTQUEUE_GROUP_API_PORT??'8188')+'/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real dependent booking stays private and archiving does not cancel it',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.setTimeout(120000);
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
    const owner=await login(), customer=await login();
    const create=(actor,path,data,headers=actor.auth)=>call(actor.api,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const run=randomUUID().slice(0,8);
    const name='Maple Studio '+run;
    const serviceName='Consultation '+run;
    const tenant=await create(owner,'/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...owner.auth,'X-Tenant-ID':tenant.id};
    const service=await create(owner,'/services',{name:serviceName,duration_min:30,capacity:1},scope);
    const stylist=await create(owner,'/schedule/professionals',{name:'Maple Stylist',specialty:'Consultation'},scope);
    const start=new Date(Date.now()+86400000).toISOString();
    const slot=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:stylist.id,starts_at:start,
      buffer_min:0,allocation:'appointment',published:true},scope);


    await page.route('**/api/v1/**',async route=>{
      const req=route.request(), observed=await req.allHeaders(), url=new URL(req.url());
      const headers={...web,Cookie:customer.cookie};
      for(const field of ['content-type','x-winterfell-session','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const body=req.postDataBuffer();
      const response=await customer.api.fetch(base+url.pathname.slice('/api/v1'.length)+url.search,
        {method:req.method(),headers,...(body?{data:body}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
    const dependentName='Sample dependent with a long synthetic name for the narrow account test';
    await page.setViewportSize({width:320,height:790});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/account#dependents');
    await page.addStyleTag({content:'html{font-size:150%}'});
    await page.getByText('Dependent profiles',{exact:true}).click();
    await page.getByRole('textbox',{name:'Dependent name'}).fill(dependentName);
    const add=page.getByRole('button',{name:'Add dependent'});
    await expect(add).toBeDisabled();
    await page.getByRole('checkbox',{name:/I confirm I have permission/}).check();
    await add.click();
    await expect(page.getByText('Dependent profile added.',{exact:true})).toBeVisible();
    const [profile]= (await call(customer.api,'/account/dependents','GET',customer.auth)).items;
    expect(profile.name).toBe(dependentName);
    await page.goto('/book');
    await page.getByRole('textbox',{name:'Search by service'}).fill(serviceName);
    await page.getByRole('button',{name:'Find service'}).click();
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    await card.getByRole('button',{name:'Explore availability'}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    await dialog.getByRole('button',{name:new RegExp('Maple Stylist.*'+serviceName)}).click();
    const choice=dialog.getByRole('combobox',{name:'Who is this appointment for?'});
    await expect(choice).toHaveValue('');
    await choice.selectOption(profile.id);
    await dialog.getByRole('button',{name:'Confirm appointment'}).click();
    await expect(page.getByText('Booked for '+dependentName,{exact:true})).toBeVisible();

    const booking=(await call(customer.api,'/schedule/bookings','GET',customer.auth)).find(row=>row.slot.id===slot.id);
    expect(booking).toMatchObject({dependent:profile,status:'confirmed'});
    const staff=(await call(owner.api,'/schedule/reception-bookings','GET',scope)).find(row=>row.id===booking.id);
    expect(staff.status).toBe('confirmed');
    expect(staff).not.toHaveProperty('dependent');
    const siblingName='Synthetic sibling '+run;
    const sibling=await create(customer,'/account/dependents',{name:siblingName,confirm_authority:true});
    const later=await create(owner,'/schedule/slots',{service_id:service.id,professional_id:stylist.id,
      starts_at:new Date(Date.parse(start)+60*60000).toISOString(),buffer_min:0,allocation:'appointment',published:true},scope);
    const siblingBooking=await create(customer,'/schedule/bookings',{slot_id:later.id,dependent_id:sibling.id});
    const siblingSnapshot=(await call(customer.api,'/schedule/bookings','GET',customer.auth)).find(row=>row.id===siblingBooking.id);
    expect(siblingSnapshot).toMatchObject({dependent:sibling,status:'confirmed'});

    await page.goto('/account#dependents');
    await page.addStyleTag({content:'html{font-size:150%}'});
    await page.getByText('Dependent profiles',{exact:true}).click();
    const archive=page.getByRole('button',{name:'Archive '+dependentName,exact:true});
    await archive.click();
    const confirm=page.getByRole('button',{name:'Confirm archive'});
    await expect(confirm).toBeVisible();
    const box=await confirm.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(321);
    await confirm.click();
    await expect(page.getByText('Profile archived. Existing appointments were not changed.',{exact:true})).toBeVisible();
    expect(await call(customer.api,'/account/dependents','GET',customer.auth)).toEqual({items:[sibling]});
    expect((await call(customer.api,'/schedule/bookings','GET',customer.auth)).find(row=>row.id===booking.id))
      .toMatchObject({dependent:profile,status:'confirmed'});
    await page.goto('/book#my-bookings');
    const history=page.locator('#my-bookings');
    const booked=history.getByRole('article').filter({has:page.getByText('Booked for '+dependentName,{exact:true})});
    const siblingCard=history.getByRole('article').filter({has:page.getByText('Booked for '+siblingName,{exact:true})});
    await expect(siblingCard.getByText('Confirmed',{exact:true})).toBeVisible();
    await booked.getByRole('button',{name:'Cancel booking',exact:true}).press('Enter');
    const review=booked.getByRole('region',{name:'Review cancellation'});
    await expect(review.getByText('Booked for '+dependentName,{exact:true})).toBeVisible();
    await expect(siblingCard.getByRole('region',{name:'Review cancellation'})).toHaveCount(0);
    const cancel=review.getByRole('button',{name:'Confirm cancellation',exact:true});
    await cancel.press('Enter');
    await expect(history.getByRole('heading',{name:'My bookings',exact:true})).toBeFocused();
    await expect(page.getByRole('status').filter({hasText:/Appointment WF-.* cancelled/})).toBeVisible();
    const after=await call(customer.api,'/schedule/bookings','GET',customer.auth);
    expect(after.find(row=>row.id===booking.id))
      .toMatchObject({dependent:profile,status:'cancelled',version:booking.version+1});
    const {ahead:beforeAhead,...otherBefore}=siblingSnapshot;
    const {ahead:afterAhead,...otherAfter}=after.find(row=>row.id===siblingBooking.id);
    expect(otherAfter).toEqual(otherBefore);
    await expect(siblingCard.getByText('Confirmed',{exact:true})).toBeVisible();
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await Promise.all(apis.map(api=>api.dispose()));
  }
});
