import {expect,test} from '@playwright/test';
const start=new Date(Date.now()+86400000).toISOString();
const end=new Date(Date.parse(start)+1800000).toISOString();
const row=(id,business)=>({id,tenant_id:id,business,category:'salon',service:'Haircut',
  timezone:'UTC',available:true,published:true,allocation:'appointment',starts_at:start,ends_at:end,
  estimated_start:start,estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,
  professional:'Sample Stylist',professional_id:'pro',specialty:'Styling',service_id:'cut'});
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

test('Expo minimum rating narrows Explore results without an account or writes',async({page})=>{
  const {requests,writes}=await stub(page);
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  await expect(page.getByText(unranked.business,{exact:true}).and(page.locator(':not([aria-hidden=true] *)'))).toBeVisible();
  await page.getByRole('radio',{name:'4 stars and up'}).click();
  await expect.poll(()=>requests.at(-1)?.rating).toBe('4');
  await expect(page.getByText(top.business,{exact:true}).and(page.locator(':not([aria-hidden=true] *)'))).toBeVisible();
  await expect(page.getByText(unranked.business,{exact:true}).and(page.locator(':not([aria-hidden=true] *)'))).toHaveCount(0);
  await page.getByRole('radio',{name:'Any rating'}).click();
  await expect(page.getByText(unranked.business,{exact:true}).and(page.locator(':not([aria-hidden=true] *)'))).toBeVisible();
  expect(writes).toEqual([]);
});