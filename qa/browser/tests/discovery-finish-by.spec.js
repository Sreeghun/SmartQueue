import {expect,test} from '@playwright/test';

test('business-local finish search narrows discovery and carries into availability without booking',async({page},info)=>{
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const slot=(id,business,starts,finish,upper,timezone='Asia/Kolkata',tenant=id)=>({
    id,tenant_id:tenant,business,category:'salon',service:'Haircut',service_id:'cut',
    professional:'Sample stylist',professional_id:'pro',specialty:'Styling',timezone,
    available:true,published:true,allocation:'appointment',starts_at:day+'T'+starts+'Z',ends_at:day+'T'+finish+'Z',
    estimated_start:day+'T'+starts+'Z',estimated_finish:day+'T'+finish+'Z',upper_finish:day+'T'+upper+'Z',
    duration_min:30,buffer_min:10,
  });
  const fit=slot('a','Quick Studio','08:00:00','08:30:00','08:40:00');
  const late=slot('late','Quick Studio','10:00:00','10:30:00','10:40:00','Asia/Kolkata',fit.tenant_id);
  const other=slot('b','Another Studio','08:00:00','08:30:00','08:40:00');
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const visit=url.searchParams.get('visit_day'),local=url.searchParams.get('day'),finish=url.searchParams.get('finish_by');
      reads.push({visit,local,finish});
      if(finish==='15:15')return route.fulfill({status:503,json:{code:'CATALOG_FINISH_LIMIT',message:'Bound exceeded.'}});
      return route.fulfill({json:local?[fit,late]:finish?[fit]:[fit,other]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  await page.goto('/book');
  const input=page.getByLabel('Estimated finish by',{exact:true});
  await expect(input).toBeDisabled();
  await page.getByLabel('Visit date',{exact:true}).fill(day);
  await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
  await input.fill('15:00');
  await expect.poll(()=>reads.at(-1)).toEqual({visit:day,local:null,finish:'15:00'});
  await expect(page.getByRole('heading',{name:fit.business})).toBeVisible();
  await expect(page.getByRole('heading',{name:other.business})).toHaveCount(0);
  await page.locator('#discover').screenshot({path:info.outputPath('winterfell-discovery-finish-by.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect(page.getByLabel('Show times estimated to finish by')).toHaveValue('15:00');
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:day,finish:null});
  await page.getByRole('button',{name:'Close booking'}).click();
  await input.fill('15:15');
  await expect(page.getByRole('alert').filter({hasText:'Narrow by service or locality'})).toBeVisible();
  await expect(page.getByRole('heading',{name:fit.business})).toHaveCount(0);
  await page.getByRole('button',{name:'Clear visit date'}).click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:null,finish:null});
  await expect(input).toHaveValue('');
  await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
  expect(writes).toEqual([]);
});
