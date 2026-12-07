import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';

const backend='http://127.0.0.1:8188';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('real waiting-room screen displays a token and clears it after the link is stopped',async({context,page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==='1';
  test.setTimeout(demo?120000:60000);
  const api=await playwright.request.newContext();
  async function call(path,method='GET',headers={},data,expected=200){
    const r=await api.fetch(backend+'/api/v1'+path,{method,headers,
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
    const lane=await create('/queue/sessions',{service_id:service.id});
    const lanePath='/queue/sessions/'+lane.id;
    const token=await create(lanePath+'/tokens',{});
    const reserve=await create('/schedule/slots',{service_id:service.id,professional_id:person.id,
      allocation:'walk_in',buffer_min:0,starts_at:new Date(now.getTime()+45*60000).toISOString()});
    await create(lanePath+'/call-next',{counter_id:counter.id,slot_id:reserve.id,
      expected_token_id:token.id,expected_version:1});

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
      const result=await api.fetch(backend+path.pathname+path.search,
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
    const ticket=screen.getByText('WF-'+String(token.token_number).padStart(4,'0'),{exact:true});
    await expect(ticket).toBeVisible();
    await expect(screen.getByText('Counter 1',{exact:true})).toBeVisible();
    await expect(screen.getByText('Synthetic staff member',{exact:true})).toHaveCount(0);
    await expect(screen.getByText('Staff-only front desk label',{exact:true})).toHaveCount(0);
    expect(boardRequests.length).toBeGreaterThan(0);
    if(demo){
      await expect(screen.getByRole('button',{name:'Skip intro'})).toBeHidden();
      await new Promise(resolve=>setTimeout(resolve,25000));
    }
    await page.bringToFront();
    await page.getByRole('button',{name:'Stop display'}).click();
    await screen.bringToFront();
    await expect(ticket).toHaveCount(0,{timeout:11000});
    await expect(screen.getByText(/This display link is unavailable/)).toBeVisible();
    expect((await call('/schedule/queue','GET',tenantHeaders)).some(b=>b.token_number===token.token_number)).toBe(true);
    if(demo)await new Promise(resolve=>setTimeout(resolve,15000));
  }finally{await api.dispose();}
});
