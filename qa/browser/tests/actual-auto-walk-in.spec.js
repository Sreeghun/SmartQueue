import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188/api/v1';
const web={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('approved automatic capacity calls the queue head without moving a booked appointment',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback API.');
  test.setTimeout(90000);
  const api=await playwright.request.newContext();
  async function call(path,method='GET',headers={},data,expected=200){
    const reply=await api.fetch(backend+path,{method,headers,maxRedirects:0,...(data===undefined?{}:{data})});
    expect(reply.status(),method+' '+path).toBe(expected);
    return reply.json();
  }
  const post=(path,headers,data)=>call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
  async function proof(){
    const challenge=await call('/auth/register','POST',{},{
      channel:'email',identifier:'auto-capacity-'+randomUUID()+'@example.com',
    },202);
    return {challenge_id:challenge.challenge_id,code:'640625'};
  }
  try{
    const otp=await proof();
    const auth=await playwright.request.newContext();
    const signIn=await auth.post(backend+'/auth/web/verify-otp',{headers:web,data:otp});
    expect(signIn.status()).toBe(200);
    const session=await signIn.json();
    const cookie=signIn.headers()['set-cookie']?.split(';',1)[0];
    await auth.dispose();
    expect(cookie).toMatch(/^__Host-wf_session=/);
    const owner={...web,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const customerSession=await call('/auth/verify-otp','POST',{},await proof());
    const customer={Authorization:'Bearer '+customerSession.access_token};
    const now=Date.now();
    const timezone=new Date(now).getUTCHours()>=20?'Pacific/Honolulu':'UTC';
    const tenant=await post('/tenants',owner,{name:'Sample walk-in studio',slug:'qa-'+randomUUID(),category:'salon',timezone});
    const scope={...owner,'X-Tenant-ID':tenant.id};
    const professional=await post('/schedule/professionals',scope,{name:'Sample stylist',specialty:'Consultation'});
    const service=await post('/services',scope,{name:'Consultation',duration_min:30,capacity:1});
    const slot=await post('/schedule/slots',scope,{service_id:service.id,professional_id:professional.id,
      starts_at:new Date(now+50*60000).toISOString(),published:true,buffer_min:5});
    const booked=await post('/schedule/bookings',customer,{slot_id:slot.id});
    const counter=await post('/queue/counters',scope,{name:'Sample counter',service_id:service.id});
    await call('/queue/counters/'+counter.id+'/assignments/'+session.user_id,'PUT',scope,{assigned:true});
    const lane=await post('/queue/sessions',scope,{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const first=await post(lanePath+'/tokens',scope,{});
    const next=await post(lanePath+'/tokens',scope,{});
    const time=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const local=ms=>{
      const p=Object.fromEntries(time.formatToParts(ms).map(row=>[row.type,row.value]));
      return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;
    };
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(), observed=await request.allHeaders(), url=new URL(request.url());
      const headers={...web,Cookie:cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const data=request.postDataBuffer();
      const reply=await api.fetch(backend+url.pathname.slice('/api/v1'.length)+url.search,
        {method:request.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    await page.getByText('Automatic walk-in capacity',{exact:true}).click();
    await page.getByRole('combobox',{name:'Professional',exact:true}).selectOption(professional.id);
    await page.getByLabel('Window start').fill(local(now));
    await page.getByLabel('Window end').fill(local(now+100*60000));
    await page.getByLabel('Approve this window and call limit').check();
    await page.getByRole('button',{name:'Save approved window'}).click();
    await expect(page.getByText('Window approved. Staff can use a safe gap on Call Next.')).toBeVisible();
    await page.getByRole('button',{name:'Find available counters'}).click();
    await page.getByRole('combobox',{name:'Assigned counter',exact:true}).selectOption(counter.id);
    await expect(page.getByText('Use an approved safe gap if one opens within 15 minutes.')).toBeVisible();
    const label='WF-'+String(first.token_number).padStart(4,'0');
    await page.locator('details').filter({has:page.getByText('Automatic walk-in capacity',{exact:true})}).last()
      .screenshot({path:info.outputPath('winterfell-automatic-walk-in.png'),animations:'disabled'});
    await page.getByRole('button',{name:'Call next: '+label}).click();
    await expect(page.getByText(label+' called to Sample counter.')).toBeVisible();
    const pending=await call(lanePath+'/tokens','GET',scope);
    expect(pending.map(row=>row.id)).toEqual([next.id]);
    expect((await call(lanePath+'/auto-walk-in','GET',scope)).remaining).toBe(0);
    const confirmed=(await call('/schedule/bookings','GET',customer))[0];
    expect(confirmed.id).toBe(booked.id);
    expect(confirmed.slot.id).toBe(slot.id);
    expect(confirmed.status).toBe('confirmed');
  }finally{await api.dispose();}
});
