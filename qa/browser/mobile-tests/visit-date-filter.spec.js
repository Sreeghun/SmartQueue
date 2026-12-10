import {expect,test} from '@playwright/test';
const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const row=(id,business,starts)=>{
  const end=new Date(Date.parse(starts)+1800000).toISOString();
  return ({id,tenant_id:id,business,category:'salon',service:'Haircut',service_id:'cut',
  professional:'Sample Stylist',professional_id:'pro',specialty:'Styling',timezone:'UTC',
  available:true,published:true,allocation:'appointment',starts_at:starts,ends_at:end,estimated_start:starts,
  estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0});
};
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

test('Expo date search validates and opens the business-local availability',async({page})=>{
  const {reads,writes}=await stub(page);
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  const input=page.getByRole('textbox',{name:'Visit date (YYYY-MM-DD)'});
  await input.fill('2026-02-30');
  await page.getByRole('button',{name:'Apply visit date'}).click();
  await expect(page.getByRole('alert')).toContainText('valid date');
  await input.fill(day);
  await page.getByRole('button',{name:'Apply visit date'}).click();
  await expect.poll(()=>reads.at(-1)?.visit).toBe(day);
  const explore=page.getByRole('button',{name:'Explore availability',exact:true});
  await expect(explore).toHaveCount(1);
  await explore.click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:day,service:null});
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Clear visit date'}).click();
  await expect(explore).toHaveCount(2);
  expect(writes).toEqual([]);
});