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

test('finish-by is an advisory web filter and never a booking action',async({page},info)=>{
  const writes=await fixture(page);
  await page.goto('/book');
  await page.getByRole('button',{name:'Explore availability'}).click();
  const sheet=page.getByRole('dialog',{name:'Book your visit'});
  const grid=sheet.locator('.wf-time-grid');
  await expect(grid.getByRole('button')).toHaveCount(2);
  await sheet.getByLabel('Show times estimated to finish by').fill('11:00');
  await expect(grid.getByRole('button')).toHaveCount(1);
  await expect(grid.getByRole('button').first()).toContainText('Taylor One');
  await expect(grid.getByRole('button').first()).toContainText('Estimated finish by');
  await sheet.locator('.wf-booking-choices').screenshot({path:info.outputPath('finish-filter.png'),animations:'disabled'});
  await sheet.getByRole('button',{name:'Clear finish-by filter'}).click();
  await expect(grid.getByRole('button')).toHaveCount(2);
  expect(writes).toEqual([]);
});