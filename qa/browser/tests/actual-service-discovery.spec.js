import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const base='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real service discovery finds the matching published time and keeps it in the booking dialog',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const visible=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(visible?120000:60000);
  const owner=await playwright.request.newContext();
  const guest=await playwright.request.newContext();
  async function call(context,path,method='GET',headers={},data,expected=200){
    const response=await context.fetch(base+path,{method,headers,...(data===undefined?{}:{data}),maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  try{
    const run=randomUUID().slice(0,8);
    const challenge=await call(owner,'/auth/register','POST',{},
      {channel:'email',identifier:'service-discovery+'+randomUUID()+'@example.com'},202);
    const login=await owner.post(base+'/auth/web/verify-otp',{headers:web,data:{challenge_id:challenge.challenge_id,code:'640625'}});
    expect(login.status()).toBe(200);
    const cookie=login.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    const session=await login.json();
    const auth={...web,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const create=(path,data,headers=auth)=>call(owner,path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
    const name='Maple Studio '+run;
    const service='Colour consultation '+run;
    const tenant=await create('/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:'UTC'});
    const scope={...auth,'X-Tenant-ID':tenant.id};
    const stylist=await create('/schedule/professionals',{name:'Maple Stylist',specialty:'Hair'},scope);
    const trim=await create('/services',{name:'Trim',duration_min:30,capacity:1},scope);
    const colour=await create('/services',{name:service,duration_min:30,capacity:1},scope);
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const slot=(id,hour)=>create('/schedule/slots',{service_id:id,professional_id:stylist.id,
      starts_at:day+'T'+hour+':00:00.000Z',buffer_min:0,allocation:'appointment',published:true},scope);
    const earlier=await slot(trim.id,'10');
    const oldBranch=await create('/branches',{name:'Former branch',timezone:'UTC'},scope);
    const old=await create('/schedule/slots',{service_id:colour.id,professional_id:stylist.id,
      starts_at:day+'T10:30:00.000Z',buffer_min:0,allocation:'appointment',published:true,branch_id:oldBranch.id},scope);
    const matching=await slot(colour.id,'11');
    const params='/schedule/catalog?one_per_business=true&tenant_id='+tenant.id;
    expect((await call(guest,params)).map(row=>row.id)).toEqual([earlier.id]);
    const serviceParams=params+'&service='+encodeURIComponent(service.toUpperCase());
    expect((await call(guest,serviceParams)).map(row=>row.id)).toEqual([old.id]);
    await call(owner,'/branches/'+oldBranch.id,'PATCH',scope,{expected_version:1,active:false});
    expect((await call(guest,serviceParams)).map(row=>row.id)).toEqual([matching.id]);

    await page.route('**/api/v1/**',async route=>{
      const url=new URL(route.request().url());
      // No mock payload: relay read-only guest requests to the isolated FastAPI process.
      if(route.request().method()!=='GET')return route.abort();
      const response=await guest.get(base+url.pathname.slice('/api/v1'.length)+url.search,{headers:web,maxRedirects:0,maxRetries:1});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });
    await page.goto('/book');
    if(visible)await page.bringToFront();
    const input=page.getByRole('textbox',{name:'Search by service'});
    await input.fill(service);
    await page.getByRole('button',{name:'Find service'}).click();
    const card=page.getByRole('article').filter({has:page.getByRole('heading',{name,exact:true})});
    await expect(card.getByText('Next available service: '+service)).toBeVisible();
    const dateReady=page.waitForResponse(response=>new URL(response.url()).searchParams.get('visit_day')===day);
    await page.getByLabel('Visit date',{exact:true}).fill(day);
    expect((await dateReady).ok()).toBe(true);
    const finishClock=page.getByLabel('Estimated finish by',{exact:true});
    await finishClock.fill('11:15');
    await expect(page.getByRole('heading',{name:'No published appointments found'})).toBeVisible();
    await expect(card).toHaveCount(0);
    await finishClock.fill('11:30');
    await expect(card.getByText('Matching published time')).toBeVisible();
    if(visible)await new Promise(resolve=>setTimeout(resolve,3500));
    await card.getByRole('button',{name:'Explore availability'}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    await expect(dialog.getByRole('button',{name:new RegExp('Maple Stylist.*'+service)})).toBeVisible();
    await expect(dialog.getByRole('button',{name:/Maple Stylist.*Trim/})).toHaveCount(0);
    await expect(dialog.getByText('Former branch',{exact:true})).toHaveCount(0);
    await expect(dialog.getByLabel('Show times estimated to finish by')).toHaveValue('11:30');
    await dialog.getByRole('button',{name:'Show all services here'}).click();
    await expect(dialog.getByRole('button',{name:/Maple Stylist.*Trim/})).toBeVisible();
    if(visible){
      console.log('WINTERFELL live availability is open in Chrome.');
      // Only hold the window after assertions so the viewer can try the controls.
      await new Promise(resolve=>setTimeout(resolve,60000));
    }
  }finally{await page.unrouteAll({behavior:"wait"});await owner.dispose();await guest.dispose();}
});
