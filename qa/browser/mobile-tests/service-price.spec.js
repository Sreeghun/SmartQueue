import {expect,test} from '@playwright/test';

test('Expo Explore keeps the budget on another day and never starts a booking',async({page},info)=>{
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const createSlot=(id,service,price,date=day)=>{
    const start=date+'T08:00:00Z', finish=date+'T08:30:00Z';
    return {id,tenant_id:'budget-business',business:'Sample Budget Studio',category:'salon',timezone:'UTC',
      service,service_id:id+'-service',professional:'Sample Stylist',professional_id:'stylist',specialty:'Styling',
      price_minor:price,price_currency:price===null?null:'INR',
      starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
      duration_min:30,buffer_min:0,allocation:'appointment',published:true,available:true};
  };
  const queries=[], writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const params=url.searchParams;
      queries.push({tenant:params.get('tenant_id'),date:params.get('day'),budget:params.get('max_price_minor')});
      const date=params.get('day')??day;
      const affordable=createSlot('haircut','Haircut',37550,date);
      const unpriced=createSlot('style','Style consultation',null,date);
      return route.fulfill({json:params.has('tenant_id')&&!params.has('max_price_minor')?[affordable,unpriced]:[affordable]});
    }
    return route.fulfill({status:404,json:{code:'RESOURCE_NOT_FOUND'}});
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  const input=page.getByRole('textbox',{name:'Maximum service price (₹)'});
  await input.fill('400.125');
  await page.getByRole('button',{name:'Apply budget'}).click();
  await expect(page.getByRole('alert')).toContainText('at most two decimal places');
  await input.fill('400.25');
  await page.getByRole('button',{name:'Apply budget'}).click();
  await expect.poll(()=>queries.at(-1)?.budget).toBe('40025');
  await expect(page.getByText('Haircut · Listed price ₹375.50')).toBeVisible();
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({tenant:'budget-business',date:day,budget:'40025'});
  await expect(page.getByText('Maximum listed price: ₹400.25')).toBeVisible();
  await expect(page.getByRole('button',{name:/Haircut.*Listed price/})).toBeVisible();
  await page.screenshot({path:info.outputPath('mobile-availability-budget.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Next',exact:true}).click();
  const nextDay=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  await expect.poll(()=>queries.at(-1)).toEqual({tenant:'budget-business',date:nextDay,budget:'40025'});
  await page.getByRole('button',{name:'Clear budget here'}).click();
  await expect.poll(()=>queries.at(-1)).toEqual({tenant:'budget-business',date:nextDay,budget:null});
  await expect(page.getByRole('button',{name:/Style consultation.*30 min/})).toBeVisible();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(page.getByRole('button',{name:'Clear budget filter'})).toBeVisible();
  expect(writes).toEqual([]);
});
