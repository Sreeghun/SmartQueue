import {expect,test} from '@playwright/test';

for(const width of [320,390])test('uncertain staff price writes need a scoped read and a fresh save at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'price-recovery-fixture',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'price-recovery-fixture',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:true,can_use_queue:true};
  const service={id:'haircut',name:'Sample haircut',duration_min:30,capacity:1,active:true,price_minor:12500,price_version:3};
  const writes=[];
  let reads=0,release;
  const pendingCheck=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/services/haircut/price'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    }
    if(path==='/services'){
      expect(req.method()).toBe('GET');
      if(++reads===2)await pendingCheck;
      return route.fulfill({json:{items:[reads===3?{...service,active:false}:service],next_cursor:null}});
    }
    if(path==='/services/haircut/price'){
      expect(req.method()).toBe('PATCH');
      writes.push(req.postDataJSON());
      if(writes.length===1)return route.fulfill({status:503,json:{message:'Temporary uncertainty'}});
      return route.fulfill({json:{...service,id:'different-service',price_minor:67500,price_version:4}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=configuration');
  const editor=page.getByRole('form',{name:'Sample haircut listed price'});
  const price=editor.getByRole('textbox',{name:/Listed price/});
  const submit=editor.getByRole('button',{name:'Save listed price'});
  const check=editor.getByRole('button',{name:'Check current price'});
  await price.fill('250.50');
  await submit.click();
  await expect(editor.getByRole('alert')).toContainText('Could not confirm the save.');
  await expect(editor.getByText('Current price not confirmed')).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(check).toBeFocused();
  expect(await editor.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await editor.screenshot({path:info.outputPath('staff-price-recovery-'+width+'.png'),animations:'disabled'});
  expect(writes).toEqual([{price_minor:25050,expected_version:3}]);
  await page.keyboard.press('Enter');
  await expect(check).toBeDisabled();
  await expect(check).toBeFocused();
  expect(writes).toHaveLength(1);
  release();
  await expect(price).toHaveValue('125');
  await expect(price).toBeFocused();
  await expect(editor.getByRole('status')).toContainText('Current price checked.');
  await price.press('Enter');
  expect(writes).toHaveLength(1);
  await price.fill('300');
  await submit.click();
  await expect(editor.getByRole('alert')).toContainText('Could not confirm the save.');
  await expect(editor.getByText('₹675.00',{exact:false})).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await check.click();
  await expect(editor.getByRole('alert')).toContainText('no longer available');
  await expect(price).toBeDisabled();
  await expect(submit).toBeDisabled();
  expect(writes).toEqual([{price_minor:25050,expected_version:3},{price_minor:30000,expected_version:3}]);
  expect(reads).toBe(3);
});
