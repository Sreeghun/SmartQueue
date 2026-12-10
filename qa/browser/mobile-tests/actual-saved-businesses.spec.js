import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';
const base='http://127.0.0.1:8199/api/v1';
const path='/account/favorites';

test('mobile saved businesses recover private state without replaying a removal',async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  await page.setViewportSize({width:320,height:790});
  const api=await playwright.request.newContext();
  let customer,loads=0;
  const writes=[];
  try{
    async function call(endpoint,method='GET',data,headers={},status=200){
      const response=await api.fetch(base+endpoint,{method,data,headers,maxRedirects:0});
      expect(response.status(),endpoint).toBe(status);
      return response.json();
    }
    const email=(label)=>label+'+'+randomUUID()+'@example.com';
    const ownerChallenge=await call('/auth/register','POST',{channel:'email',identifier:email('favorites-owner')},{},202);
    const owner=await call('/auth/verify-otp','POST',{challenge_id:ownerChallenge.challenge_id,code:'640625'});
    const organization=await call('/tenants','POST',{name:'Sample Maple Studio',slug:'qa-'+randomUUID(),
      category:'salon',timezone:'Asia/Kolkata'},{Authorization:'Bearer '+owner.access_token,'Idempotency-Key':randomUUID()},201);
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),seen=req.headers(),url=new URL(req.url()),headers={};
      for(const name of ['content-type','authorization','idempotency-key'])if(seen[name])headers[name]=seen[name];
      const endpoint=url.pathname.slice('/api/v1'.length);
      if(endpoint===path&&req.method()==='GET'&&++loads===1)return route.fulfill({json:{items:[]}});
      const reply=await api.fetch(base+endpoint+url.search,{method:req.method(),headers,
        data:req.postDataBuffer()??undefined,maxRedirects:0});
      if(endpoint==='/auth/verify-otp'&&reply.ok()){
        customer={Authorization:'Bearer '+(await reply.json()).access_token};
        await call(path+'/'+organization.id,'POST',{saved:true},customer);
      }
      if(endpoint===path+'/'+organization.id&&req.method()==='POST'){
        expect(reply.status()).toBe(200);
        writes.push(req.postDataJSON());
        return route.fulfill({status:503,json:{message:'Response lost after removing'}});
      }
      await route.fulfill({status:reply.status(),contentType:'application/json',body:await reply.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Profile'}).click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email',{exact:true}).fill(email('favorites-customer'));
    await page.getByRole('button',{name:'Request code'}).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button',{name:'Verify',exact:true}).click();
    await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
    await page.getByRole('tab',{name:'Explore'}).click();
    const reload=page.getByRole('button',{name:'Reload saved businesses',exact:true});
    const remove=page.getByRole('button',{name:'Remove Sample Maple Studio from saved',exact:true});
    await expect(reload).toBeVisible();
    await expect(remove).toHaveCount(0);
    expect(loads).toBe(1);
    await reload.click();
    await expect(remove).toBeVisible();
    expect(loads).toBe(2);
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(reload).toBeVisible();
    await expect(remove).toHaveCount(0);
    expect(writes).toEqual([{saved:false}]);
    expect(await call(path,'GET',undefined,customer)).toEqual([]);
    await reload.click();
    await expect(page.getByText('Save a business from its availability screen.',{exact:true})).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(loads).toBe(3);
    expect(await call('/schedule/bookings','GET',undefined,customer)).toEqual([]);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
