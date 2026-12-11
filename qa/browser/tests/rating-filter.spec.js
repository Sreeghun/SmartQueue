import {expect,test} from '@playwright/test';
const start=new Date(Date.now()+86400000).toISOString();
const end=new Date(Date.parse(start)+30*60000).toISOString();
const row=(id,business)=>({id,tenant_id:id,business,category:'salon',service:'Haircut',
  timezone:'UTC',professional:'Sample Stylist',specialty:'Styling',available:true,published:true,allocation:'appointment',
  starts_at:start,estimated_start:start,ends_at:end,estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0});
const top=row('rated','Sample Rated Studio');
const unranked=row('unrated','Sample Unrated Studio');
async function stub(page){
  const requests=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const rating=url.searchParams.get('min_rating');
      requests.push({rating,service:url.searchParams.get('service')});
      return route.fulfill({json:rating?[top]:[top,unranked]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  return {requests,writes};
}

test('customer combines minimum rating with service search and clears it independently',async({page},info)=>{
  const {requests,writes}=await stub(page);
  await page.goto('/book');
  await expect(page.getByRole('heading',{name:unranked.business})).toBeVisible();
  await page.getByLabel('Search by service').fill('Haircut');
  await page.getByRole('button',{name:'Find service'}).click();
  const filter=page.getByLabel('Minimum business rating');
  await filter.selectOption('4');
  await expect.poll(()=>requests.at(-1)).toEqual({rating:'4',service:'Haircut'});
  await expect(page.getByRole('heading',{name:top.business})).toBeVisible();
  await expect(page.getByRole('heading',{name:unranked.business})).toHaveCount(0);
  await page.locator('#discover').screenshot({path:info.outputPath('rating-filter.png'),animations:'disabled'});
  await filter.selectOption('0');
  await expect.poll(()=>requests.at(-1)).toEqual({rating:null,service:'Haircut'});
  await expect(page.getByRole('heading',{name:unranked.business})).toBeVisible();
  expect(writes).toEqual([]);
});