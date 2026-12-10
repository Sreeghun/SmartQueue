import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';
const base='http://127.0.0.1:8188/api/v1';
const browserOrigin={Origin:'https://winterfell.test','X-Winterfell-Web':'1'};

test('a lost price response is rechecked without repeating a real price write',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=='1','Requires the isolated loopback test API.');
  const api=await playwright.request.newContext();
  const changes=[];
  try{
    async function call(path,method,headers={},data,expected=200){
      const res=await api.fetch(base+path,{method,headers,data,maxRedirects:0});
      expect(res.status(),path).toBe(expected);
      return res;
    }
    const challenge=await (await call('/auth/register','POST',{},
      {channel:'email',identifier:'service-price+'+randomUUID()+'@example.com'},202)).json();
    const login=await call('/auth/web/verify-otp','POST',browserOrigin,
      {challenge_id:challenge.challenge_id,code:'640625'});
    const session=await login.json();
    const cookie=login.headers()['set-cookie']?.split(';',1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    const account={...browserOrigin,Cookie:cookie,'X-Winterfell-Session':session.session_id};
    const tenant=await (await call('/tenants','POST',{...account,'Idempotency-Key':randomUUID()},
      {name:'Maple Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'},201)).json();
    const scope={...account,'X-Tenant-ID':tenant.id};
    const service=await (await call('/services','POST',{...scope,'Idempotency-Key':randomUUID()},
      {name:'Consultation',duration_min:30,capacity:1},201)).json();
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),headers={...browserOrigin,Cookie:cookie};
      const seen=await req.allHeaders();
      for(const name of ['content-type','x-winterfell-session','x-tenant-id','idempotency-key'])
        if(seen[name])headers[name]=seen[name];
      const path=url.pathname.slice('/api/v1'.length);
      const price=path===`/services/${service.id}/price`&&req.method()==='PATCH';
      const reply=await api.fetch(base+path+url.search,{method:req.method(),headers,
        data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(price){
        changes.push(req.postDataJSON());
        expect(reply.status()).toBe(200);
        if(changes.length===1)return route.fulfill({status:503,json:{message:'Response lost after saving'}});
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/operations?tab=configuration');
    const editor=page.getByRole('form',{name:'Consultation listed price'});
    await editor.getByLabel('Listed price for Consultation (₹)').fill('410.25');
    await editor.getByRole('button',{name:'Save listed price'}).click();
    const recheck=editor.getByRole('button',{name:/refresh|check/i});
    await expect(recheck).toBeVisible();
    await expect(editor.getByRole('button',{name:'Save listed price'})).toBeDisabled();
    expect(changes).toEqual([{price_minor:41025,expected_version:1}]);
    await recheck.click();
    await expect(editor.getByText('₹410.25',{exact:false})).toBeVisible();
    expect(changes).toHaveLength(1);
    const view=await (await call('/services','GET',scope)).json();
    expect(view.items.find(s=>s.id===service.id)).toMatchObject({price_minor:41025,price_version:2});
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
