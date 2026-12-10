import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

const base='http://127.0.0.1:8199/api/v1';

test('public professional summaries narrow real mobile availability without selecting or booking',async({page,playwright},info)=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING!=='1','Requires isolated PostgreSQL test API.');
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
    const tenant=await create('/tenants',{name:'Cedar Discovery Studio',slug:'qa-'+randomUUID(),category:'salon',timezone:'Asia/Kolkata'});
    const service=await create('/services',{name:'Consultation',duration_min:30,capacity:1},tenant.id);
    const branch=await create('/branches',{name:'Sample Main Branch',timezone:'Asia/Kolkata'},tenant.id);
    for(const [name,specialty,hour] of [['Sample Mira','Hair care','08'],['Sample Arun','Personal care','09']]){
      const professional=await create('/schedule/professionals',{name,specialty},tenant.id);
      await create('/schedule/slots',{service_id:service.id,professional_id:professional.id,branch_id:branch.id,
        starts_at:day+'T'+hour+':00:00Z',allocation:'appointment',buffer_min:0,published:true},tenant.id);
    }
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
      const result=await api.get(base+url.pathname.slice('/api/v1'.length)+url.search,{maxRedirects:0,maxRetries:1});
      await route.fulfill({status:result.status(),contentType:'application/json',body:await result.body()});
    });
    await page.setViewportSize({width:390,height:844});
    await page.goto('/');
    const discover=page.getByRole('button',{name:'Explore appointments',exact:true});
    await expect(discover).toBeVisible();
    await expect(page.getByText(/Connection: Failed/)).toHaveCount(0);
    const tabLabel=await page.getByRole('tab',{name:'My Token'}).getByText('My Token',{exact:true}).boundingBox();
    expect(tabLabel).not.toBeNull();
    expect(tabLabel.y+tabLabel.height).toBeLessThanOrEqual(844);
    await page.screenshot({path:info.outputPath('winterfell-mobile-home.png'),animations:'disabled'});
    await discover.click();
    await expect(page.getByLabel('Search',{exact:true})).toBeVisible();
    await page.getByLabel('Search',{exact:true}).fill('Cedar Discovery Studio');
    await page.getByRole('button',{name:'Explore availability',exact:true}).click();
    const summaries=page.getByRole('button',{name:'View professional summaries'});
    await expect(page.getByRole('button',{name:/Sample Mira · Consultation/})).toBeVisible();
    await summaries.scrollIntoViewIfNeeded();
    await summaries.click();
    await page.getByRole('button',{name:'About Sample Mira'}).click();
    await expect(page.getByText('Services: Consultation',{exact:true})).toBeVisible();
    await expect(page.getByText('Appointment locations: Sample Main Branch',{exact:true})).toBeVisible();
    await expect(page.getByText(/Next available time:/)).toBeVisible();
    const action=page.getByRole('button',{name:'Show times for Sample Mira'});
    await action.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath('winterfell-mobile-professional-summary.png'),animations:'disabled'});
    await action.click();
    await expect(page.getByText('Availability filtered below. No appointment selected.')).toBeVisible();
    await expect(page.getByRole('button',{name:/Sample Mira · Consultation/})).toBeVisible();
    await expect(page.getByRole('button',{name:/Sample Arun · Consultation/})).toHaveCount(0);
    expect(writes).toEqual([]);
  }finally{
    await page.unrouteAll({behavior:'wait'});
    await api.dispose();
  }
});
