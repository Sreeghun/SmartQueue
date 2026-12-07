import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Opt-in only. Browser fetches are relayed to the locally started test API;
// neither the server responses nor database writes are mocked.
const backend = 'http://127.0.0.1:8188/api/v1';
const web = { Origin:'https://winterfell.test', 'X-Winterfell-Web':'1' };
const otp = '640625';

const ticketScenario=process.env.SMARTQUEUE_PRINTABLE_TICKET==='1';
test(ticketScenario?'real printable ticket: prints only an existing walk-in ticket':
  'real API shift: browser marks a missed call and rejoins the original token', async ({ page, playwright }) => {
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT !== '1', 'Requires the isolated loopback test API.');
  const visibleDemo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  const printable=ticketScenario;
  if(printable)await page.addInitScript(()=>{ window.print=()=>{ window.__testPrintCount=(window.__testPrintCount||0)+1; }; });
  test.setTimeout(visibleDemo?120000:60000);
  const api = await playwright.request.newContext();
  async function call(path, method='GET', headers={}, data, expected=200) {
    const result = await api.fetch(backend+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(result.status(),method+' '+path).toBe(expected);
    return result.json();
  }
  const post = (path, headers, data) => call(path,'POST',{...headers,'Idempotency-Key':randomUUID()},data,201);
  async function register(prefix, browser=false) {
    const identity={channel:'email',identifier:prefix+'+'+randomUUID()+'@example.com'};
    const challenge=await call('/auth/register','POST',{},identity,202);
    const proof={challenge_id:challenge.challenge_id,code:otp};
    if(browser){
      const verified=await api.post(backend+'/auth/web/verify-otp',{headers:web,data:proof,maxRedirects:0});
      expect(verified.status()).toBe(200);
      const session=await verified.json();
      const cookie=verified.headers()['set-cookie']?.split(';',1)[0];
      expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
      return {id:session.user_id,cookie,headers:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
    }
    const session=await call('/auth/verify-otp','POST',{},proof);
    return {id:session.user_id,headers:{Authorization:'Bearer '+session.access_token}};
  }
  try {
    const account=await register('qa-owner',true);
    const customer=await register('qa-customer');
    const now=new Date();
    const tenant=await post('/tenants',account.headers,{name:'Maple Studio (test shift)',
      slug:'qa-'+randomUUID(),category:'salon',timezone:now.getUTCHours()<20?'UTC':'Pacific/Honolulu'});
    const scope={...account.headers,'X-Tenant-ID':tenant.id};
    const service=await post('/services',scope,{name:'Consultation',duration_min:30,capacity:1});
    const person=await post('/schedule/professionals',scope,{name:'Demo professional',specialty:'Demo'});
    async function slot(allocation, offset) {
      return post('/schedule/slots',scope,{service_id:service.id,professional_id:person.id,
        allocation,published:allocation==='appointment',buffer_min:0,
        starts_at:new Date(now.getTime()+offset*60000).toISOString()});
    }
    const reserve=await slot('walk_in',30);
    const appointment=await slot('appointment',90);
    const saved=await post('/schedule/bookings',customer.headers,{slot_id:appointment.id});
    const counter=await post('/queue/counters',scope,{service_id:service.id,name:'Front counter'});
    await call('/queue/counters/'+counter.id+'/assignments/'+account.id,'PUT',scope,{assigned:true});
    const lane=await post('/queue/sessions',scope,{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const first=await post(lanePath+'/tokens',scope,{});
    const next=await post(lanePath+'/tokens',scope,{});
    await post(lanePath+'/call-next',scope,{counter_id:counter.id,slot_id:reserve.id,
      expected_token_id:first.id,expected_version:first.version});

    // Adapt the browser's localhost-origin request to the backend's test-only
    // HTTPS origin and real signed test cookie. Forward actual payloads and responses.
    await page.route('**/api/v1/**',async route=>{
      const req=route.request();
      const observed=await req.allHeaders();
      const path=new URL(req.url());
      const headers={...web,Cookie:account.cookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(observed[field])headers[field]=observed[field];
      }
      const data=req.postDataBuffer();
      const remote=await api.fetch('http://127.0.0.1:8188'+path.pathname+path.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:remote.status(),contentType:'application/json',body:await remote.body()});
    });
    await page.goto('/queue');
    const tokenLabel=(number)=>'WF-'+String(number).padStart(4,'0');
    if(visibleDemo){
      await expect(page.getByRole('heading',{name:'Queue command'})).toBeVisible();
      await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
    if(printable){
      await page.getByText('Service queue sessions',{exact:true}).click();
      await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
      const label=tokenLabel(next.token_number);
      await page.getByRole('button',{name:'Preview ticket '+label}).click();
      const ticket=page.getByRole('dialog',{name:'Walk-in ticket preview'});
      await expect(ticket.getByText(label,{exact:true})).toBeVisible();
      await expect(ticket.getByText('Walk-in ticket',{exact:true})).toBeVisible();
      expect(await page.evaluate(()=>window.__testPrintCount||0)).toBe(0);
      await page.emulateMedia({media:'print'});
      await expect(page.locator('main.wf-command-main')).toBeHidden();
      await expect(page.getByText(label,{exact:true}).filter({visible:true})).toHaveCount(1);
      await expect(page.getByRole('button',{name:'Print ticket',exact:true})).toBeHidden();
      await page.emulateMedia({media:'screen'});
      await ticket.getByRole('button',{name:'Print ticket',exact:true}).click();
      expect(await page.evaluate(()=>window.__testPrintCount||0)).toBe(1);
      expect((await call(lanePath+'/tokens','GET',scope)).map(row=>row.token_number)).toEqual([next.token_number]);
      const bookings=await call('/schedule/bookings','GET',customer.headers);
      expect(bookings.find(row=>row.id===saved.id)?.status).toBe('confirmed');
      if(visibleDemo)await new Promise(resolve=>setTimeout(resolve,
        process.env.SMARTQUEUE_SHIFT_BUNDLE==='1'?20000:45000));
      return;
    }
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Mark not present'}).click();
    await expect.poll(async()=> (await call(lanePath+'/skipped-tokens','GET',scope)).map(row=>row.id)).toEqual([first.id]);
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    await page.getByRole('button',{name:'Find missed calls'}).click();
    await page.getByRole('button',{name:'Rejoin '+tokenLabel(first.token_number)+' at back'}).click();
    await expect(page.getByText(tokenLabel(first.token_number)+' rejoined at the back of the queue.')).toBeVisible();
    const final=await call(lanePath+'/tokens','GET',scope);
    expect(final.map(row=>[row.id,row.token_number])).toEqual([
      [next.id,next.token_number],[first.id,first.token_number],
    ]);
    const bookings=await call('/schedule/bookings','GET',customer.headers);
    expect(bookings.find(row=>row.id===saved.id)?.status).toBe('confirmed');
    if(visibleDemo)await new Promise(resolve=>setTimeout(resolve,45000));
  } finally {
    await api.dispose();
  }
});
