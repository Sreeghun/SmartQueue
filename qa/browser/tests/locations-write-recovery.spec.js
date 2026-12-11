import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`unconfirmed inventory changes require a fresh read at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  const id='22222222-2222-4222-8222-222222222222';
  const tenant={id:'inventory-fixture',name:'Sample Branch Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'inventory-fixture',user_id:'inventory-member',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true};
  const branch={id,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata'};
  const requests=[];let writes=0;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches'||path==='/branches/'+id||path==='/resources'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      const method=req.method();
      requests.push(method+' '+path);
      if(method!=='GET'){
        writes++;
        expect(method).toBe('PATCH');
        expect(req.postDataJSON()).toEqual({expected_version:2,active:false});
        return route.fulfill({status:width===320?503:409,json:{code:width===320?'UNAVAILABLE':'STALE_VERSION'}});
      }
      if(path==='/branches'){
        if(requests.filter(entry=>entry==='GET /branches').length===2)return route.fulfill({status:503,json:{code:'UNAVAILABLE'}});
        return route.fulfill({json:{items:[writes?{...branch,version:3,active:false}:branch],next_cursor:null}});
      }
      expect(url.searchParams.get('branch_id')).toBe(id);
      return route.fulfill({json:{items:[],next_cursor:null}});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:'html {font-size:150% !important;}'});
  const panel=page.locator('#locations-inventory');
  await panel.locator('summary').first().click();
  const branchPicker=panel.getByLabel('Branch for resources');
  await branchPicker.selectOption(id);
  await expect(panel.getByText('No resources in this branch.')).toBeVisible();
  const archive=panel.getByRole('button',{name:'Archive branch Central Studio'});
  await archive.focus();
  await page.keyboard.press('Enter');
  const check=panel.getByRole('button',{name:'Check current inventory'});
  await expect(check).toBeFocused();
  await expect(archive).toBeDisabled();
  await expect(panel.getByRole('button',{name:'Create resource'})).toBeDisabled();
  await expect(panel.getByText('Inventory changes are paused until you check the current inventory. No change will be sent again.')).toBeVisible();
  if(width===390)await panel.getByText('Inventory changes are paused', {exact:false}).screenshot({path:info.outputPath('winterfell-inventory-write-recovery.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toHaveText('Request failed (503).');
  await expect(check).not.toHaveAttribute('aria-disabled','true');
  await expect(check).toBeFocused();
  await expect(archive).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('button',{name:'Reactivate branch Central Studio'})).toBeEnabled();
  await expect(panel.getByRole('button',{name:'Refresh inventory'})).toBeFocused();
  await expect(branchPicker).toHaveValue(id);
  await expect(panel.getByText('Current inventory checked.',{exact:false})).toBeVisible();
  expect(requests).toEqual(['GET /branches','GET /resources','PATCH /branches/'+id,'GET /branches','GET /branches','GET /resources']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toBe(1);
});
