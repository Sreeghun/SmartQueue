import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real owner service modes protect existing appointments and restrict new customer flows',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const api=await playwright.request.newContext();

  async function call(path,method='GET',headers={},data,expected=200){
    const response=await api.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }
  async function register(role){
    return call('/auth/register','POST',{}, {channel:'email',identifier:role+'+'+randomUUID()+'@example.com'},202);
  }
  const post=(path,headers,data,expected=201)=>call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,expected);
  const dwell=ms=>new Promise(resolve=>setTimeout(resolve,ms));

  try{
    const ownerChallenge=await register('mode-owner');
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:ownerChallenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const owner=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
    const auth={...origin,Cookie:cookie,'X-Winterfell-Session':owner.session_id};

    const customerChallenge=await register('mode-customer');
    const customer=await call('/auth/verify-otp','POST',{}, {challenge_id:customerChallenge.challenge_id,code:'640625'});
    const customerAuth={Authorization:'Bearer '+customer.access_token};
    const now=Date.now();
    const timezone=new Date(now).getUTCHours()<19?'UTC':'Pacific/Honolulu';
    const tenant=await post('/tenants',auth,{name:'Maple Studio (service modes)',slug:'qa-'+randomUUID(),
      category:'salon',timezone});
    const scope={...auth,'X-Tenant-ID':tenant.id};
    const serviceName='Consultation';
    const service=await post('/services',scope,{name:serviceName,duration_min:30,capacity:1});
    expect(service.mode).toBe('hybrid');
    const professional=await post('/schedule/professionals',scope,{name:'Demo professional',specialty:'Consultations'});
    const counter=await post('/queue/counters',scope,{service_id:service.id,name:'Front counter'});
    await call('/queue/counters/'+counter.id+'/assignments/'+owner.user_id,'PUT',scope,{assigned:true});
    const slot=(allocation,minutes)=>post('/schedule/slots',scope,{service_id:service.id,professional_id:professional.id,
      allocation,published:allocation==='appointment',buffer_min:0,starts_at:new Date(now+minutes*60000).toISOString()});
    await slot('walk_in',60);
    const reserved=await slot('appointment',120);
    const open=await slot('appointment',180);
    const booking=await post('/schedule/bookings',customerAuth,{slot_id:reserved.id});
    expect(booking.status).toBe('confirmed');
    const catalog='/schedule/catalog?tenant_id='+tenant.id;
    expect((await call(catalog)).map(item=>item.id)).toContain(open.id);

    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=await req.allHeaders(),url=new URL(req.url());
      const headers={...origin,Cookie:cookie};
      for(const name of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[name])headers[name]=observed[name];
      }
      const data=req.postDataBuffer();
      const response=await api.fetch(backend+url.pathname+url.search,{method:req.method(),headers,
        ...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:response.status(),contentType:'application/json',body:await response.body()});
    });

    const row=page.getByRole('form',{name:serviceName+' service mode'});
    const select=row.getByLabel('Mode for '+serviceName);
    const change=async(mode,label,version)=>{
      await select.selectOption(mode);
      const [response]=await Promise.all([
        page.waitForResponse(response=>response.request().method()==='PATCH'&&
          new URL(response.url()).pathname==='/api/v1/services/'+service.id+'/mode'),
        row.getByRole('button',{name:'Save service mode'}).click(),
      ]);
      expect(response.request().postDataJSON()).toEqual({mode,expected_version:version});
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({id:service.id,mode,mode_version:version+1});
      await expect(row.getByText('Current mode: '+label,{exact:false})).toBeVisible();
      const persisted=(await call('/services','GET',scope)).items.find(item=>item.id===service.id);
      expect(persisted).toMatchObject({mode,mode_version:version+1});
    };

    await page.goto('/operations?tab=configuration');
    if(demo){
      await page.bringToFront();
      await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    }
    await row.scrollIntoViewIfNeeded();
    await expect(row.getByText(/Current mode: Appointments and walk-ins/)).toBeVisible();
    await change('queue_only','Walk-ins only',service.mode_version);
    expect((await call(catalog)).map(item=>item.id)).not.toContain(open.id);
    expect(await post('/schedule/bookings',customerAuth,{slot_id:open.id},404)).toMatchObject({code:'RESOURCE_NOT_FOUND'});
    expect(await call('/schedule/bookings','GET',customerAuth)).toEqual([
      expect.objectContaining({id:booking.id,status:'confirmed'}),
    ]);
    if(demo)await dwell(13000);

    await page.reload();
    await expect(select).toHaveValue('queue_only');
    expect(await call('/queue/sessions','GET',scope)).toEqual([]);
    await row.scrollIntoViewIfNeeded();
    await change('appointment_only','Appointments only',service.mode_version+1);
    expect((await call(catalog)).map(item=>item.id)).toContain(open.id);
    expect(await post('/queue/sessions',scope,{service_id:service.id},409)).toMatchObject({code:'SERVICE_MODE_CONFLICT'});
    expect((await call('/schedule/bookings','GET',customerAuth)).find(item=>item.id===booking.id)?.status).toBe('confirmed');
    if(demo)await dwell(12000);

    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await expect(page.getByRole('button',{name:'Open queue session'})).toBeDisabled();
    await expect(page.getByLabel('Service to open').locator('option',{hasText:serviceName})).toHaveCount(0);
  }finally{await api.dispose();}
});
