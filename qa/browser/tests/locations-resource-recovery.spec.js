import {expect,test} from '@playwright/test';

test('phone staff can retry a branch equipment outage without changing branch or sending a write',async({page},info)=>{
  await page.setViewportSize({width:320,height:720});
  const first='11111111-1111-4111-8111-111111111111';
  const second='22222222-2222-4222-8222-222222222222';
  const tenant={id:'inventory-fixture',name:'Sample Branch Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'inventory-fixture',user_id:'inventory-member',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:true,can_use_queue:true};
  const branchReads=[],resourceReads=[],writes=[];
  let release,received;
  const retryStarted=new Promise(resolve=>{received=resolve;});
  const retryReply=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches'||path==='/resources'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(req.method()!=='GET')writes.push(req.method());
      if(path==='/branches'){
        branchReads.push(path);
        return route.fulfill({json:{items:[
          {id:first,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata'},
          {id:second,name:'North Studio',active:true,version:3,timezone:'Asia/Kolkata'},
        ],next_cursor:null}});
      }
      const branch=url.searchParams.get('branch_id');
      resourceReads.push(branch);
      if(resourceReads.length===1)return route.fulfill({status:503,json:{code:'UNAVAILABLE'}});
      if(resourceReads.length===2){received();await retryReply;}
      return route.fulfill({json:{items:branch===first?[
        {id:'33333333-3333-4333-8333-333333333333',name:'Consultation camera',kind:'Equipment',active:true,version:4,branch_id:first},
      ]:[],next_cursor:null}});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  const panel=page.locator('#locations-inventory');
  await panel.locator('summary').first().click();
  const selector=panel.getByLabel('Branch for resources');
  await selector.selectOption(first);
  const retry=panel.getByRole('button',{name:'Retry loading resources'});
  await expect(panel.getByText('Could not load resources for Central Studio.')).toBeVisible();
  await expect(panel.getByRole('heading',{name:'Central Studio'})).toBeVisible();
  await expect(selector).toHaveValue(first);
  await retry.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath('locations-resource-retry-320.png'),animations:'disabled'});
  await retry.focus();
  await page.keyboard.press('Enter');
  await retryStarted;
  await expect(retry).toBeDisabled();
  await expect(panel.getByText('Loading resources for Central Studio.')).toBeVisible();
  await expect(panel.getByText('Updating inventory.',{exact:true})).toHaveCount(0);
  release();
  await expect(panel.getByRole('heading',{name:'Consultation camera'})).toBeVisible();
  await expect(selector).toBeFocused();
  await selector.selectOption(second);
  await expect(panel.getByText('No resources in this branch.')).toBeVisible();
  await expect(panel.getByRole('heading',{name:'Consultation camera'})).toHaveCount(0);
  expect(branchReads).toHaveLength(1);
  expect(resourceReads).toEqual([first,first,second]);
  expect(writes).toEqual([]);
});
