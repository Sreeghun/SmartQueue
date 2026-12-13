import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real counter repeats, holds and moves an anonymous call before resuming it',async({context,page,playwright},testInfo)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?150000:115000);
  const api=await playwright.request.newContext();
  const counterApi=await playwright.request.newContext();
  const publicApi=await playwright.request.newContext();
  async function call(path,method='GET',headers={},data,expected=200,client=api){
    const r=await client.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(r.status(),method+' '+path).toBe(expected);
    return r.json();
  }
  try{
    const challenge=await call('/auth/register','POST',{},
      {channel:'email',identifier:'screen+'+randomUUID()+'@example.com'},202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const me=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);
    const auth={...origin,Cookie:cookie,'X-Winterfell-Session':me.session_id};
    const now=new Date();
    const tenant=await call('/tenants','POST',auth,{name:'Maple Studio (display test)',
      slug:'qa-'+randomUUID(),category:'salon',timezone:now.getUTCHours()<20?'UTC':'Pacific/Honolulu'},201);
    const tenantHeaders={...auth,'X-Tenant-ID':tenant.id};
    const create=(path,data)=>call(path,'POST',{...tenantHeaders,'Idempotency-Key':randomUUID()},data,201);
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1});
    const person=await create('/schedule/professionals',{name:'Synthetic staff member',specialty:'Consultation'});
    const counter=await create('/queue/counters',{service_id:service.id,name:'Staff-only front desk label'});
    await call('/queue/counters/'+counter.id+'/assignments/'+me.user_id,'PUT',tenantHeaders,{assigned:true});
    const destination=await create('/queue/counters',{service_id:service.id,name:'Second station'});
    const lane=await create('/queue/sessions',{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const token=await create(lanePath+'/tokens',{});
    const reserve=await create('/schedule/slots',{service_id:service.id,professional_id:person.id,
      allocation:'walk_in',buffer_min:0,starts_at:new Date(Date.now()+(demo?45*60000:20_000)).toISOString()});
    const dispatched=await create(lanePath+'/call-next',{counter_id:counter.id,slot_id:reserve.id,
      expected_token_id:token.id,expected_version:1});

    const address={channel:'email',identifier:'counter+'+randomUUID()+'@example.com'};
    const invite=await call('/staff/invitations','POST',tenantHeaders,{...address,role:'counter_staff'},201);
    const counterChallenge=await call('/auth/register','POST',{},address,202);
    const counterLogin=await counterApi.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:counterChallenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(counterLogin.status()).toBe(200);
    const operator=await counterLogin.json();
    const operatorCookie=counterLogin.headers()['set-cookie']?.split(';',1)[0];
    const operatorHeaders={...origin,Cookie:operatorCookie,'X-Winterfell-Session':operator.session_id,'X-Tenant-ID':tenant.id};
    await call('/account/invitations/'+invite.id+'/accept','POST',operatorHeaders,undefined,200,counterApi);
    await call('/queue/counters/'+counter.id+'/assignments/'+operator.user_id,'PUT',tenantHeaders,{assigned:true});

    await call('/queue/counters/'+destination.id+'/assignments/'+operator.user_id,'PUT',tenantHeaders,{assigned:true});
    const boardRequests=[];
    // This loopback-only relay adapts the test origin. It does not mock responses,
    // and deliberately never adds a staff cookie to the public snapshot request.
    await context.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()),received=await req.allHeaders();
      const board=path.pathname==='/api/v1/waiting-room';
      const headers=board?{Authorization:received.authorization}:{...origin,Cookie:cookie};
      if(board){
        expect(received.cookie).toBeUndefined();
        expect(path.search).toBe('');
        boardRequests.push(path.pathname);
      }else{
        for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
          if(received[field])headers[field]=received[field];
        }
      }
      const data=req.postDataBuffer();
      const result=await (board?publicApi:api).fetch(backend+path.pathname+path.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting-room display',{exact:true}).click();
    await page.getByRole('button',{name:'Check display'}).click();
    await page.getByRole('button',{name:'Enable display'}).click();
    await expect(page.getByText('Counter 1 = Staff-only front desk label')).toBeVisible();
    const link=page.getByRole('link',{name:'Open waiting-room display'});
    const [screen]=await Promise.all([context.waitForEvent('page'),link.click()]);
    await screen.bringToFront();
    await expect(screen.getByRole('heading',{name:'Waiting room'})).toBeVisible();
    if(!demo){
      await screen.setViewportSize({width:320,height:790});
      await screen.emulateMedia({reducedMotion:'reduce'});
      await screen.addStyleTag({content:'html{font-size:175%}'});
    }
    const ticket=screen.getByText('WF-'+String(token.token_number).padStart(4,'0'),{exact:true});
    await expect(ticket).toBeVisible();
    await expect(screen.getByText('Counter 1',{exact:true})).toBeVisible();
    if(!demo){
      for(const item of [ticket,screen.getByText('Counter 1',{exact:true})]){
        const r=await item.boundingBox();
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x+r.width).toBeLessThanOrEqual(321);
      }
      expect(await screen.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
    await expect(screen.getByText('Synthetic staff member',{exact:true})).toHaveCount(0);
    await expect(screen.getByText('Staff-only front desk label',{exact:true})).toHaveCount(0);
    expect(boardRequests.length).toBeGreaterThan(0);
    const station=await context.newPage();
    await station.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()),received=await req.allHeaders();
      const headers={...origin,Cookie:operatorCookie};
      for(const field of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key']){
        if(received[field])headers[field]=received[field];
      }
      const data=req.postDataBuffer();
      const result=await counterApi.fetch(backend+path.pathname+path.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await station.goto(page.url());
    await expect(station.getByRole('heading',{name:'Your counters'})).toBeVisible();
    await station.getByRole('button',{name:'Call again',exact:true}).click();
    await expect(station.getByRole('status').filter({hasText:/called again to/})).toBeVisible();
    await expect(station.getByRole('button',{name:'Call again',exact:true})).toHaveCount(0);
    await screen.bringToFront();
    await expect(screen.getByText('Called again',{exact:true})).toBeVisible({timeout:11000});
    await expect(ticket).toBeVisible();
    await station.bringToFront();
    const front=station.getByRole('region',{name:'Staff-only front desk label'});
    const second=station.getByRole('region',{name:'Second station'});
    await front.getByRole('button',{name:'Put on hold'}).click();
    await expect(front.getByText(/On hold · service not started/)).toBeVisible();
    await expect(front.getByRole('button',{name:'Start service'})).toBeDisabled();
    await front.getByLabel('Move held call to').selectOption(destination.id);
    station.once('dialog',dialog=>dialog.accept());
    await front.getByRole('button',{name:'Move call',exact:true}).click();
    await expect(second.getByText(/On hold · service not started/)).toBeVisible();
    await expect(front.getByText(/On hold · service not started/)).toHaveCount(0);
    await station.screenshot({path:testInfo.outputPath('winterfell-held-call-at-second-station.png'),animations:'disabled'});
    await screen.bringToFront();
    await expect(screen.getByText('On hold',{exact:true})).toBeVisible({timeout:11000});
    await expect(screen.getByText('Counter 2',{exact:true})).toBeVisible();
    await expect(ticket).toBeVisible();
    await station.bringToFront();
    await second.getByRole('button',{name:'Resume call'}).click();
    await expect(second.getByText(/Called again ·/)).toBeVisible();
    await screen.bringToFront();
    await expect(screen.getByText('Called again',{exact:true})).toBeVisible({timeout:11000});
    await expect(ticket).toBeVisible();
    if(!demo){
      await station.bringToFront();
      const start=second.getByRole('button',{name:'Start service',exact:true});
      await expect(start).toBeEnabled({timeout:30000});
      await start.press('Enter');
      await expect(second.getByText(/In service/)).toBeVisible();
      await screen.bringToFront();
      await expect(screen.getByText('Serving',{exact:true})).toBeVisible({timeout:15000});
      await expect(screen.getByText('Counter 2',{exact:true})).toBeVisible();
      await expect(ticket).toBeVisible();
      for(const privateLabel of ['Synthetic staff member','Staff-only front desk label','Second station']){
        await expect(screen.getByText(privateLabel,{exact:true})).toHaveCount(0);
      }
      await station.bringToFront();
      await second.getByRole('button',{name:'Complete service',exact:true}).press('Enter');
      await expect(second.getByRole('button',{name:'Complete service',exact:true})).toHaveCount(0);
      await screen.bringToFront();
      await expect(screen.getByText('No tokens called yet.',{exact:true})).toBeVisible({timeout:15000});
      await expect(ticket).toHaveCount(0);
    }
    await station.close();
    if(demo){
      await expect(screen.getByRole('button',{name:'Skip intro'})).toBeHidden();
      await new Promise(resolve=>setTimeout(resolve,25000));
    }
    await page.bringToFront();
    await page.getByRole('button',{name:'Stop display'}).click();
    await screen.bringToFront();
    await expect(ticket).toHaveCount(0,{timeout:11000});
    await expect(screen.getByText(/This display link is unavailable/)).toBeVisible();
    const final=(await call('/schedule/queue','GET',tenantHeaders)).find(b=>b.id===dispatched.id);
    expect(final).toMatchObject({token_number:token.token_number,...(demo?{}:{status:'completed'})});
    if(demo)await new Promise(resolve=>setTimeout(resolve,15000));
  }finally{await context.unrouteAll({behavior:"wait"});await Promise.all([api.dispose(),counterApi.dispose(),publicApi.dispose()]);}
});
