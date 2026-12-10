import {expect,test} from '@playwright/test';

const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const row=(id,business,timezone,starts,finish,upper)=>({
  id,tenant_id:id,business,category:'salon',service:'Haircut',service_id:'cut',professional:'Sample Stylist',
  professional_id:'pro',specialty:'Styling',timezone,available:true,published:true,allocation:'appointment',
  starts_at:day+'T'+starts+':00Z',ends_at:day+'T'+finish+':00Z',estimated_start:day+'T'+starts+':00Z',duration_min:30,buffer_min:0,
  estimated_finish:day+'T'+finish+':00Z',upper_finish:day+'T'+upper+':00Z',
});
const match=row('sample-india','Sample India Studio','Asia/Kolkata','08:00','08:30','09:00');
const late=row('sample-utc','Sample Later Studio','UTC','14:00','14:25','14:31');

test('Expo discovery finish-by is date-bound, conservative, read-only and recoverable',async({page},info)=>{
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const visit=url.searchParams.get('visit_day'), local=url.searchParams.get('day'), finish=url.searchParams.get('finish_by');
      reads.push({visit,local,finish});
      if(finish==='13:00')return route.fulfill({status:503,json:{code:'CATALOG_FINISH_LIMIT',message:'Too many rows.'}});
      return route.fulfill({json:local?[match]:[match,late]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  const finish=page.getByRole('textbox',{name:'Estimated finish by across businesses (HH:MM)'});
  const results=page.getByRole('button',{name:'Explore availability',exact:true});
  await expect(finish).toHaveCount(0);
  await page.getByRole('textbox',{name:'Visit date (YYYY-MM-DD)'}).fill(day);
  await page.getByRole('button',{name:'Apply visit date'}).click();
  await expect(results).toHaveCount(2);
  const apply=page.getByRole('button',{name:'Apply discovery finish-by filter'});
  await finish.fill('24:00');
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('24-hour time');
  expect(reads.filter(r=>r.finish)).toHaveLength(0);
  await finish.fill('14:30');
  await apply.click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:day,local:null,finish:'14:30'});
  await expect(results).toHaveCount(1);
  await expect(results.locator('..')).toContainText('Sample India Studio');
  await results.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("mobile-discovery-finish-by.png"),animations:"disabled"});
  await results.click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:day,finish:null});
  await expect(page.getByText('Finish-by filter: 14:30',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await finish.fill('13:00');
  await apply.click();
  await expect(page.getByText('Too many appointments to estimate safely.',{exact:false})).toBeVisible();
  await expect(results).toHaveCount(0);
  await page.getByRole('button',{name:'Clear visit date'}).click();
  await expect(finish).toHaveCount(0);
  await expect(results).toHaveCount(2);
  expect(writes).toEqual([]);
});
