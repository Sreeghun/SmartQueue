import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';

test('Expo web matches the actual buffered finish in each business timezone',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires the isolated loopback test API.');
  const api=await playwright.request.newContext();
  try{
    async function call(path,method='GET',data,headers={},status=200){
      const response=await api.fetch(base+path,{method,data,headers,maxRedirects:0,maxRetries:1});
      expect(response.status(),path).toBe(status);
      return response.json();
    }
    const challenge=await call('/auth/register','POST',{channel:'email',identifier:randomUUID()+'@example.com'},{},202);
    const token=(await call('/auth/verify-otp','POST',{challenge_id:challenge.challenge_id,code:'640625'})).access_token;
    const create=(path,data,tenant)=>call(path,'POST',data,{Authorization:'Bearer '+token,'Idempotency-Key':randomUUID(),
      ...(tenant?{'X-Tenant-ID':tenant}:{})},201);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const search='Finish check '+randomUUID().slice(0,8);
    for(const [zone,name] of [['UTC','Maple Studio UTC'],['Asia/Kolkata','Maple Studio India']]){
      const tenant=await create('/tenants',{name,slug:'qa-'+randomUUID(),category:'salon',timezone:zone});
      const service=await create('/services',{name:search,duration_min:30,capacity:1},tenant.id);
      const professional=await create('/schedule/professionals',{name:'Sample stylist',specialty:'Consultation'},tenant.id);
      await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,
        starts_at:day+'T10:00:00Z',allocation:'appointment',buffer_min:15,published:true},tenant.id);
    }
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
      const result=await api.get(base+url.pathname.slice('/api/v1'.length)+url.search,{maxRedirects:0,maxRetries:1});
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.goto('/');
    await page.getByRole('tab',{name:'Explore'}).click();
    await page.getByLabel('Search by service',{exact:true}).fill(search);
    await page.getByRole('button',{name:'Find service'}).click();
    await page.getByLabel('Visit date (YYYY-MM-DD)',{exact:true}).fill(day);
    await page.getByRole('button',{name:'Apply visit date'}).click();
    const clock=page.getByLabel('Estimated finish by across businesses (HH:MM)');
    await clock.fill('10:44');
    await page.getByRole('button',{name:'Apply discovery finish-by filter'}).click();
    await expect(page.getByText('No available appointments found.',{exact:true})).toBeVisible();
    await clock.fill('10:45');
    await page.getByRole('button',{name:'Apply discovery finish-by filter'}).click();
    const result=page.getByRole('button',{name:'Explore availability',exact:true});
    await expect(result).toHaveCount(1);
    await expect(result.locator('..')).toContainText('Maple Studio UTC');
    await expect(result.locator('..')).toContainText('With buffer:');
    await result.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('winterfell-mobile-finish-discovery.png'),animations:'disabled'});
    await result.click();
    await expect(page.getByLabel('Show times estimated to finish by (HH:MM)')).toHaveValue('10:45');
    expect(writes).toEqual([]);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
