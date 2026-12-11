import {expect,test} from '@playwright/test';

test('public discovery combines service and locality and clears each independently',async({page},info)=>{
  const starts=new Date(Date.now()+3600000).toISOString();
  const end=new Date(Date.parse(starts)+30*60000).toISOString();
  const business=(id,name)=>({id,tenant_id:id,business:name,category:'salon',service:'Haircut',
    timezone:'Asia/Kolkata',professional:'Sample Stylist',specialty:'Styling',available:true,published:true,allocation:'appointment',
  starts_at:starts,estimated_start:starts,ends_at:end,estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0});
  const local=business('demo-local','Sample Hanamkonda Studio');
  const elsewhere=business('demo-outside','Sample Kazipet Studio');
  const queries=[],writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const area=url.searchParams.get('locality');
      queries.push({area,service:url.searchParams.get('service')});
      return route.fulfill({json:area==="Hanamkonda & Park"?[local]:[local,elsewhere]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  await page.goto('/book');
  await expect(page.getByRole('heading',{name:elsewhere.business})).toBeVisible();
  await page.getByLabel('Search by service').fill('Haircut');
  await page.getByRole('button',{name:'Find service'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({area:null,service:'Haircut'});
  await page.getByLabel('Search by locality').fill('  Hanamkonda & Park  ');
  await page.getByRole('button',{name:'Find locality'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({area:'Hanamkonda & Park',service:'Haircut'});
  await expect(page.getByRole('heading',{name:local.business})).toBeVisible();
  await expect(page.getByRole('heading',{name:elsewhere.business})).toHaveCount(0);
  await page.locator('#discover').screenshot({path:info.outputPath('locality-discovery.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Clear service'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({area:'Hanamkonda & Park',service:null});
  await page.getByRole('button',{name:'Clear locality'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({area:null,service:null});
  await expect(page.getByRole('heading',{name:elsewhere.business})).toBeVisible();
  expect(writes).toEqual([]);
});
