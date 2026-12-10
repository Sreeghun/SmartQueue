import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';
const endpoint='/account/dependents';

test('mobile Profile recovers a private dependent list before allowing writes',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  test.setTimeout(60_000);
  await page.setViewportSize({width:320,height:780});
  const api=await playwright.request.newContext();
  let recovered=false;
  let reads=0;
  const writes=[];
  let auth;
  try{
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),observed=req.headers(),url=new URL(req.url()),headers={};
      for(const key of ['content-type','authorization','idempotency-key'])if(observed[key])headers[key]=observed[key];
      const path=url.pathname.slice('/api/v1'.length);
      if(path===endpoint&&req.method()==='GET'){
        reads++;
        if(!recovered)return route.fulfill({status:503,json:{detail:'Unavailable'}});
      }else if(path===endpoint||path.startsWith(endpoint+'/'))writes.push(req.method());
      const reply=await api.fetch(base+path+url.search,{
        method:req.method(),headers,data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(path==='/auth/verify-otp'&&reply.ok())auth={Authorization:'Bearer '+(await reply.json()).access_token};
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill('mobile-dependent+'+randomUUID()+'@example.com');
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    const retry=page.getByRole('button',{name:/retry profiles|refresh profiles/i});
    await expect(retry).toBeVisible();
    await expect(page.getByRole('button',{name:'Add dependent'})).toHaveCount(0);
    expect(reads).toBe(1);
    expect(writes).toHaveLength(0);
    recovered=true;
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('No active dependent profiles.')).toBeVisible();
    expect(reads).toBe(2);
    const name=page.getByLabel('Dependent name');
    await name.fill('Sample Mobile Dependent');
    const add=page.getByRole('button',{name:'Add dependent'});
    await expect(add).toBeDisabled();
    await page.getByRole('checkbox',{name:/I confirm I have permission/}).click();
    await add.click();
    const archive=page.getByRole('button',{name:'Archive Sample Mobile Dependent'});
    await expect(archive).toBeVisible();
    const list=async()=>{
      const response=await api.get(base+endpoint,{headers:auth});
      expect(response.status()).toBe(200);
      return (await response.json()).items;
    };
    expect((await list()).map(x=>x.name)).toEqual(['Sample Mobile Dependent']);
    await archive.click();
    await page.getByRole('button',{name:'Confirm archive'}).click();
    await expect(page.getByText('No active dependent profiles.')).toBeVisible();
    expect(await list()).toEqual([]);
    expect(writes).toEqual(['POST','DELETE']);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
