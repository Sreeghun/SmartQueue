import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {expect,test} from '@playwright/test';
const base='http://127.0.0.1:8199/api/v1';
const path='/auth/sessions';

test('mobile revokes only the reviewed other session and checks an uncertain response',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(85_000);
  await page.setViewportSize({width:390,height:844});
  const api=await playwright.request.newContext();
  const identifier='mobile-devices+'+randomUUID()+'@example.com';
  let visibleBearer,allowedAfter,expectedTarget,reads=0;
  const writes=[];
  try{
    async function call(endpoint,method='GET',data,headers={},code=200){
      const r=await api.fetch(base+endpoint,{method,data,headers,maxRedirects:0});
      expect(r.status(),endpoint).toBe(code);
      return r;
    }
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),u=new URL(req.url()),seen=req.headers(),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(seen[key])headers[key]=seen[key];
      const endpoint=u.pathname.slice('/api/v1'.length);
      const reply=await api.fetch(base+endpoint+u.search,{method:req.method(),headers,
        data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(endpoint==='/auth/register'&&reply.ok())allowedAfter=Date.parse((await reply.json()).resend_after);
      if(endpoint==='/auth/verify-otp'&&reply.ok())visibleBearer={Authorization:'Bearer '+(await reply.json()).access_token};
      if(endpoint===path){
        reads++;
        expect(headers.authorization).toBe(visibleBearer.Authorization);
        expect(seen.cookie).toBeUndefined();
      }
      if(endpoint.startsWith(path+'/')&&req.method()==='POST'){
        expect(endpoint).toBe(path+'/'+expectedTarget+'/revoke');
        expect(reply.status()).toBe(200);
        writes.push(endpoint);
        return route.fulfill({status:503,json:{message:'Response lost after revocation'}});
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(identifier);
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    expect(Number.isFinite(allowedAfter)).toBe(true);
    await delay(Math.max(0,allowedAfter-Date.now()+500));
    const attempt=await(await call('/auth/login','POST',{channel:'email',identifier},{},202)).json();
    const second=await(await call('/auth/verify-otp','POST',{challenge_id:attempt.challenge_id,code:'640625'})).json();
    const secondBearer={Authorization:'Bearer '+second.access_token};
    const secondList=await(await call(path,'GET',undefined,secondBearer)).json();
    expectedTarget=secondList.find(row=>row.current)?.session_id;
    expect(expectedTarget).toBeTruthy();
    const read=page.getByRole('button',{name:'Review active sessions',exact:true});
    await expect(read).toBeVisible();
    expect(reads).toBe(0);
    await read.focus();await page.keyboard.press('Enter');
    const review=page.getByRole('button',{name:'Review revocation',exact:true});
    await expect(review).toHaveCount(1);
    await review.focus();await page.keyboard.press('Enter');
    await expect(page.getByRole('button',{name:'Keep session',exact:true})).toBeFocused();
    expect(writes).toHaveLength(0);
    const confirm=page.getByRole('button',{name:'Confirm revocation',exact:true});
    await confirm.focus();await page.keyboard.press('Enter');
    const check=page.getByRole('button',{name:'Check sessions again',exact:true});
    await expect(check).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await call(path,'GET',undefined,secondBearer,401);
    await check.focus();await page.keyboard.press('Enter');
    await expect(page.getByText('This is your only active session.',{exact:true})).toBeVisible();
    await expect(review).toHaveCount(0);
    expect(writes).toHaveLength(1);
    expect(reads).toBe(2);
    expect(await(await call(path,'GET',undefined,visibleBearer)).json()).toHaveLength(1);
  }finally{await page.unrouteAll({behavior:'wait'});await api.dispose();}
});
