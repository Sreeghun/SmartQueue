import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';
const base='http://127.0.0.1:8188/api/v1';
const origin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('owner recovers a synthetic professional request in the loopback-only workspace',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=='1','Requires isolated development UI and the opted-in test API.');
  await page.setViewportSize({width:390,height:844});
  const api=await playwright.request.newContext();
  const requests=[];
  try{
    async function call(endpoint,method,headers={},data,code=200){
      const r=await api.fetch(base+endpoint,{method,headers,data,maxRedirects:0});
      expect(r.status(),endpoint).toBe(code);
      return r;
    }
    const start=await(await call('/auth/register','POST',{},
      {channel:'email',identifier:'business-verification+'+randomUUID()+'@example.com'},202)).json();
    const login=await call('/auth/web/verify-otp','POST',origin,{challenge_id:start.challenge_id,code:'640625'});
    const session=await login.json(),cookie=login.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    const owner={...origin,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const business=await(await call('/tenants','POST',{...owner,'Idempotency-Key':randomUUID()},
      {name:'Synthetic Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'},201)).json();
    const scope={...owner,'X-Tenant-ID':business.id};
    const professional=await(await call('/schedule/professionals','POST',{...scope,'Idempotency-Key':randomUUID()},
      {name:'Sample professional',specialty:'Consultation'},201)).json();
    const path='/professionals/'+professional.id+'/test-verification-request';
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),u=new URL(req.url()),seen=await req.allHeaders(),headers={...origin,Cookie:cookie};
      for(const k of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key'])if(seen[k])headers[k]=seen[k];
      const endpoint=u.pathname.slice('/api/v1'.length);
      const reply=await api.fetch(base+endpoint+u.search,{method:req.method(),headers,
        data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(endpoint===path&&req.method()==='POST'){
        expect(reply.status()).toBe(200);
        requests.push(req.postDataJSON());
        return route.fulfill({status:503,json:{message:'Response lost after save'}});
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/operations?tab=business-profile');
    const panel=page.getByRole('region',{name:'Professional verification test'});
    await panel.getByLabel('Professional for test request').selectOption(professional.id);
    const submit=panel.getByRole('button',{name:'Submit test request',exact:true});
    await expect(submit).toBeDisabled();
    await panel.getByRole('checkbox').check();
    await submit.click();
    const check=panel.getByRole('button',{name:'Check test request status',exact:true});
    await expect(check).toBeVisible();
    await expect(submit).toHaveCount(0);
    await check.click();
    await expect(panel.getByText('Test request recorded. This is not a public verification.',{exact:true})).toBeVisible();
    expect(requests).toEqual([{attested:true}]);
    expect(await(await call(path,'GET',scope)).json()).toEqual({
      status:'requested',submitted_at:expect.any(String),
    });
    expect(await(await call('/tenants','GET',owner)).json()).toMatchObject({items:[{id:business.id,status:'active'}]});
    await expect(panel.getByLabel('Synthetic registry reference')).toBeVisible();
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
