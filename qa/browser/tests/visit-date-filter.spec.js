import {expect,test} from '@playwright/test';
const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const end=starts=>new Date(Date.parse(starts)+30*60000).toISOString();
const row=(id,business,starts)=>({id,tenant_id:id,business,category:'salon',service:'Haircut',service_id:'cut',
  professional:'Sample Stylist',professional_id:'pro',specialty:'Styling',timezone:'UTC',
  available:true,published:true,allocation:'appointment',starts_at:starts,estimated_start:starts,
  ends_at:end(starts),estimated_finish:end(starts),upper_finish:end(starts),duration_min:30,buffer_min:0});
const match=row('visit-business','Sample Date Studio',day+'T10:00:00Z');
const other=row('other-business','Sample Different Day Studio',new Date(Date.now()+86400000).toISOString());
async function stub(page){
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const visit=url.searchParams.get('visit_day'), local=url.searchParams.get('day');
      reads.push({visit,local,service:url.searchParams.get('service')});
      return route.fulfill({json:visit||local?[match]:[other,match]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  return {reads,writes};
}

test('web date search combines with service and opens the chosen date',async({page},info)=>{
  const {reads,writes}=await stub(page);
  await page.goto('/book');
  await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
  await page.getByLabel('Search by service').fill('Haircut');
  await page.getByRole('button',{name:'Find service'}).click();
  await page.getByLabel('Visit date',{exact:true}).fill(day);
  await expect.poll(()=>reads.at(-1)).toEqual({visit:day,local:null,service:'Haircut'});
  await expect(page.getByRole('heading',{name:match.business})).toBeVisible();
  await expect(page.getByRole('heading',{name:other.business})).toHaveCount(0);
  await page.locator('#discover').screenshot({path:info.outputPath('visit-date-filter.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:day,service:'Haircut'});
  await page.getByRole('button',{name:'Close booking'}).click();
  await page.getByRole('button',{name:'Clear visit date'}).click();
  await expect.poll(()=>reads.some(r=>r.visit===null&&r.local===null&&r.service==='Haircut')).toBeTruthy();
  await expect(page.getByRole('heading',{name:other.business})).toBeVisible();
  expect(writes).toEqual([]);
});