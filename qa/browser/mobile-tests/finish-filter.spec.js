import {expect,test} from '@playwright/test';

const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
function slot(id,professional,start,finish,upper){
  const stamp=clock=>day+'T'+clock+':00Z';
  return {id,tenant_id:'estimate-studio',business:'Sample Estimate Studio',category:'salon',timezone:'UTC',
    service:'Haircut',service_id:'haircut',professional_id:id+'-pro',professional,specialty:'Styling',
    starts_at:stamp(start),ends_at:stamp(finish),estimated_start:stamp(start),estimated_finish:stamp(finish),
    upper_finish:stamp(upper),duration_min:30,buffer_min:0,allocation:'appointment',published:true,available:true};
}
async function fixture(page){
  const fast=slot('first','Taylor One','09:00','09:30','09:45');
  const later=slot('second','Taylor Two','10:00','10:30','11:30');
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(), url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog'))
      return route.fulfill({json:url.searchParams.has('tenant_id')?[fast,later]:[fast]});
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  return writes;
}

test('Expo filters by the conservative finish and clears without writes',async({page})=>{
  const writes=await fixture(page);
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  await page.getByRole('button',{name:'Explore availability'}).click();
  const later=page.getByRole('button',{name:/Taylor Two.*Haircut/});
  await expect(later).toBeVisible();
  const input=page.getByRole('textbox',{name:'Show times estimated to finish by (HH:MM)'});
  await input.fill('11:00');
  await page.getByRole('button',{name:'Apply finish-by filter'}).click();
  await expect(later).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Taylor One.*Haircut.*Estimated finish by/})).toBeVisible();
  await page.getByRole('button',{name:'Clear finish-by filter'}).click();
  await expect(later).toBeVisible();
  expect(writes).toEqual([]);
});