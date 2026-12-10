import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real kiosk recovers one ticket after a lost response and stops when revoked',async({context,page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const api=await playwright.request.newContext();
  const publicApi=await playwright.request.newContext();

  async function call(path,method='GET',headers={},data,expected=200){
    const response=await api.fetch(backend+'/api/v1'+path,{method,headers,
      ...(data===undefined?{}:{data}),maxRedirects:0});
    expect(response.status(),method+' '+path).toBe(expected);
    return response.json();
  }

  try{
    const challenge=await call('/auth/register','POST',{},
      {channel:'email',identifier:'kiosk+'+randomUUID()+'@example.com'},202);
    const signed=await api.post(backend+'/api/v1/auth/web/verify-otp',{headers:origin,
      data:{challenge_id:challenge.challenge_id,code:'640625'},maxRedirects:0});
    expect(signed.status()).toBe(200);
    const member=await signed.json();
    const cookie=signed.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie?.startsWith('__Host-wf_session=')).toBe(true);

    const auth={...origin,Cookie:cookie,'X-Winterfell-Session':member.session_id};
    const tenant=await call('/tenants','POST',auth,{name:'Maple Studio (kiosk test)',
      slug:'qa-'+randomUUID(),category:'salon',
      timezone:new Date().getUTCHours()<20?'UTC':'Pacific/Honolulu'},201);
    const tenantHeaders={...auth,'X-Tenant-ID':tenant.id};
    const create=(path,data)=>call(path,'POST',{...tenantHeaders,'Idempotency-Key':randomUUID()},data,201);
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1});
    const lane=await create('/queue/sessions',{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const attempts=[];
    let screen;

    // Relay to the real server. Drop the first committed response intentionally
    // so the public UI must use its original key to recover the existing ticket.
    await context.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),observed=await req.allHeaders();
      const publicKiosk=url.pathname==='/api/v1/kiosk'||url.pathname==='/api/v1/kiosk/check-in';
      const issuing=url.pathname==='/api/v1/kiosk/check-in';
      if(screen&&req.frame().page()===screen)expect(publicKiosk).toBe(true);
      const headers=publicKiosk?{Authorization:observed.authorization}:{...origin,Cookie:cookie};
      if(publicKiosk){
        expect(observed.cookie).toBeUndefined();
        expect(observed['x-tenant-id']).toBeUndefined();
        expect(observed['x-winterfell-session']).toBeUndefined();
        expect(url.search).toBe('');
        expect(observed.authorization).toMatch(/^Kiosk [A-Za-z0-9_-]{43}$/);
      }
      for(const name of (publicKiosk?['content-type','idempotency-key']:
        ['content-type','x-winterfell-session','x-tenant-id','idempotency-key'])){
        if(observed[name])headers[name]=observed[name];
      }
      const data=req.postDataBuffer();
      const result=await (publicKiosk?publicApi:api).fetch(backend+url.pathname+url.search,
        {method:req.method(),headers,...(data?{data}:{}),maxRedirects:0});
      if(issuing){
        expect(data?.toString()).toBe('{}');
        expect(observed['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
        const body=await result.json();
        attempts.push({key:observed['idempotency-key'],status:result.status(),body});
        if(attempts.length===1&&result.status()===201){
          await route.abort('failed');
          return;
        }
        await route.fulfill({status:result.status(),json:body});
        return;
      }
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });

    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Walk-in kiosk',{exact:true}).click();
    await page.getByRole('button',{name:'Check kiosk'}).click();
    await page.getByRole('button',{name:'Enable kiosk'}).click();
    const [opened]=await Promise.all([context.waitForEvent('page'),page.getByRole('link',{name:'Open kiosk'}).click()]);
    screen=opened;
    await screen.bringToFront();
    await expect(screen.getByRole('heading',{name:'Walk-in check-in'})).toBeVisible();
    if(!demo){
      await screen.setViewportSize({width:320,height:790});
      await screen.emulateMedia({reducedMotion:'reduce'});
      await screen.addStyleTag({content:'html{font-size:150%}'});
    }
    await screen.getByRole('button',{name:'Get a walk-in ticket'}).click();
    await screen.getByRole('button',{name:'Try again'}).click();
    await expect.poll(()=>attempts.map(entry=>entry.status)).toEqual([201,201]);
    expect(attempts[1].key).toBe(attempts[0].key);
    expect(attempts[1].body).toEqual(attempts[0].body);
    const number=attempts[0].body.token_number;
    const ticket=screen.getByText('WF-'+String(number).padStart(4,'0'),{exact:true});
    await expect(ticket).toBeVisible();
    if(!demo){
      const done=screen.getByRole('button',{name:/Done.*next visitor/});
      const box=await done.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(321);
      await done.click({trial:true});
      expect(await screen.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
    expect((await call(lanePath+'/tokens','GET',tenantHeaders)).map(row=>row.token_number)).toEqual([number]);
    if(demo)await new Promise(resolve=>setTimeout(resolve,25000));

    await screen.getByRole('button',{name:/Done.*next visitor/}).click();
    await expect(ticket).toHaveCount(0);
    await expect(screen.getByRole('button',{name:'Get a walk-in ticket'})).toBeEnabled();
    await page.bringToFront();
    await page.getByRole('button',{name:'Stop kiosk'}).click();
    await expect(page.getByText('Kiosk check-in stopped.',{exact:true})).toBeVisible();
    await screen.bringToFront();
    await screen.getByRole('button',{name:'Get a walk-in ticket'}).click();
    await expect(screen.getByText(/This kiosk link is unavailable/)).toBeVisible();
    expect(attempts.map(entry=>entry.status)).toEqual([201,201,404]);
    expect(attempts[2].key).not.toBe(attempts[0].key);
    expect((await call(lanePath+'/tokens','GET',tenantHeaders)).map(row=>row.token_number)).toEqual([number]);
    if(demo)await new Promise(resolve=>setTimeout(resolve,10000));
  }finally{
    await context.unrouteAll({behavior:'wait'});
    await Promise.all([publicApi.dispose(),api.dispose()]);
  }
});
