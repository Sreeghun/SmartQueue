import {expect,test} from '@playwright/test';

test('customer budget carries into availability and clears independently',async({page},info)=>{
  const start=new Date(Date.now()+3600000).toISOString();
  const end=new Date(Date.parse(start)+30*60_000).toISOString();
  const slot={id:'priced-slot',tenant_id:'studio',business:'Sample Budget Studio',category:'salon',
    service:'Haircut',service_id:'haircut',professional:'Sample Stylist',specialty:'Styling',
    timezone:'Asia/Kolkata',available:true,published:true,starts_at:start,ends_at:end,duration_min:30,buffer_min:0,
    estimated_start:start,estimated_finish:end,upper_finish:end,allocation:'appointment',price_minor:37550,price_currency:'INR'};
  const budgets=[];
  let writes=0;
  await page.route('**/api/v1/**',route=>{
    const req=route.request(), url=new URL(req.url());
    if(req.method()!=='GET')writes++;
    if(url.pathname.endsWith('/schedule/catalog')){
      budgets.push([url.searchParams.get('tenant_id'),url.searchParams.get('max_price_minor')]);
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  await page.goto('/book');
  const budget=page.getByRole('textbox',{name:'Maximum service price (₹)'});
  await budget.fill('400.125');
  await page.getByRole('button',{name:'Apply budget'}).click();
  await expect(page.getByText('Enter a budget in rupees',{exact:false})).toBeVisible();
  await budget.fill('400.25');
  await page.getByRole('button',{name:'Apply budget'}).click();
  await expect.poll(()=>budgets.at(-1)).toEqual([null,'40025']);
  await expect(page.getByText('Haircut · Listed price ₹375.50')).toBeVisible();
  await page.locator('#discover').screenshot({path:info.outputPath('service-price-discovery.png'),animations:'disabled'});
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect.poll(()=>budgets.at(-1)).toEqual(['studio','40025']);
  await expect(page.getByText('Maximum listed price: ₹400.25')).toBeVisible();
  await page.getByRole('button',{name:'Clear budget here'}).click();
  await expect.poll(()=>budgets.at(-1)).toEqual(['studio',null]);
  await page.getByRole('button',{name:'Close booking'}).click();
  await expect(page.getByRole('button',{name:'Clear budget',exact:true})).toBeVisible();
  expect(writes).toBe(0);
});

test('manager submits exact paise and clears the listed price',async({page})=>{
  const tenant={id:'price-studio',name:'Sample studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'price-session',user_id:'price-manager',can_use_operations:true,can_use_queue:true,
    expires_at:new Date(Date.now()+1800000).toISOString()};
  let service={id:'haircut',name:'Haircut',duration_min:30,capacity:1,active:true,price_minor:null,price_version:1};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant],next_cursor:null}});
    if(path==='/services')return route.fulfill({json:{items:[service],next_cursor:null}});
    if(path==='/services/haircut/price'&&req.method()==='PATCH'){
      const body=req.postDataJSON();
      writes.push([req.headers()['x-tenant-id'],req.headers()['x-winterfell-session'],body]);
      service={...service,price_minor:body.price_minor,price_version:service.price_version+1};
      return route.fulfill({json:service});
    }
    if(path.startsWith('/schedule/')||path.startsWith('/queue/'))return route.fulfill({json:[]});
    return route.fulfill({status:404,json:{message:'Not part of fixture'}});
  });
  await page.goto('/operations?tab=configuration');
  const input=page.getByRole('textbox',{name:'Listed price for Haircut (₹)'});
  await input.fill('375.50');
  await page.getByRole('button',{name:'Save listed price'}).click();
  const editor=page.getByRole('form',{name:'Haircut listed price'});
  await expect(editor.getByText('₹375.50',{exact:false})).toBeVisible();
  await input.fill('');
  await page.getByRole('button',{name:'Remove listed price'}).click();
  await expect(editor.getByText('No price listed',{exact:false})).toBeVisible();
  expect(writes).toEqual([
    [tenant.id,session.session_id,{price_minor:37550,expected_version:1}],
    [tenant.id,session.session_id,{price_minor:null,expected_version:2}],
  ]);
});
