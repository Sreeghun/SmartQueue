import {expect,test} from '@playwright/test';

const branch='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const resource='33333333-3333-4333-8333-333333333333';
const tenant={id:'locations-receipt-fixture',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
const session={session_id:'inventory-fixture',user_id:'inventory-member',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true};
const room={id:resource,branch_id:branch,name:'Consultation room',kind:'Room',active:true,version:4};

for(const width of [320,390,1280])test(`resource saves require verified receipts and branch reads at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  const writes=[]; const reads=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path.startsWith('/branches')||path.startsWith('/resources')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    }
    if(path==='/branches')return route.fulfill({json:{items:[
      {id:branch,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata'},
      {id:other,name:'North Studio',active:true,version:1,timezone:'Asia/Kolkata'},
    ],next_cursor:null}});
    if(path==='/resources'&&req.method()==='GET'){
      reads.push(url.searchParams.get('branch_id'));
      const row=reads.length===1?room:reads.length===2
        ?{...room,branch_id:other,name:'Wrong branch room',active:false,version:5}
        :{...room,active:false,version:5};
      return route.fulfill({json:{items:[row],next_cursor:null}});
    }
    if(path==='/resources/'+resource&&req.method()==='PATCH'){
      writes.push(req.postDataJSON());
      const response=writes.length===1?{...room,active:false,version:width===320?5:4,
        branch_id:width===320?other:branch}:{...room,version:6};
      return route.fulfill({json:response});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:`html {font-size:${width===320?200:150}% !important;}`});
  const panel=page.locator('#locations-inventory');
  await panel.locator('summary').first().click();
  const selector=panel.getByLabel('Branch for resources');
  await selector.selectOption(branch);
  const archive=panel.getByRole('button',{name:'Archive resource Consultation room'});
  await archive.focus();
  await page.keyboard.press('Enter');
  const check=panel.getByRole('button',{name:'Check current inventory'});
  await expect(check).toBeFocused();
  await expect(panel.getByText('Resource archived.',{exact:true})).toHaveCount(0);
  await expect(archive).toBeDisabled();
  expect(writes).toEqual([{expected_version:4,active:false}]);

  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toHaveText('Resources could not be verified for this branch.');
  await expect(check).toBeFocused();
  await expect(archive).toBeDisabled();
  await expect(panel.getByText('Wrong branch room')).toHaveCount(0);
  expect(writes).toHaveLength(1);

  await page.keyboard.press('Enter');
  const reactivate=panel.getByRole('button',{name:'Reactivate resource Consultation room'});
  await expect(reactivate).toBeEnabled();
  await expect(panel.getByRole('button',{name:'Refresh inventory'})).toBeFocused();
  await expect(selector).toHaveValue(branch);
  expect(reads).toEqual([branch,branch,branch]);
  expect(writes).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const card=panel.getByRole('article').filter({has:page.getByRole('heading',{name:'Consultation room',exact:true})});
  await card.getByText('Edit resource',{exact:true}).click();
  const name=card.getByLabel('Resource name');
  await expect(name).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const input=await name.boundingBox();
  expect(input.x).toBeGreaterThanOrEqual(0);
  expect(input.x+input.width).toBeLessThanOrEqual(width);
  expect(input.width).toBeGreaterThanOrEqual(120);
  await reactivate.focus();
  const action=await reactivate.boundingBox();
  expect(action.height).toBeGreaterThanOrEqual(44);
  expect(action.width).toBeGreaterThanOrEqual(44);
  expect(action.x).toBeGreaterThanOrEqual(0);
  expect(action.x+action.width).toBeLessThanOrEqual(width);
  if(width===390) await card.screenshot({path:info.outputPath('winterfell-resource-card-390.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Resource reactivated.',{exact:true})).toBeVisible();
  expect(writes).toEqual([{expected_version:4,active:false},{expected_version:5,active:true}]);
});
