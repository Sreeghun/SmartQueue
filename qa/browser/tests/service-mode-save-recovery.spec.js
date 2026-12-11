import {expect,test} from '@playwright/test';

for(const width of [320,390])test('service mode uncertainty needs a scoped read and explicit new change at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
    document.documentElement.style.fontSize='125%';
  }));
  const tenant={id:'mode-fixture',name:'Sample Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'mode-fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const service={id:'haircut',name:'Sample haircut',duration_min:30,capacity:1,active:true,mode:'hybrid',mode_version:3};
  const writes=[];
  let reads=0;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/services/haircut/mode'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    }
    if(path==='/services'){
      expect(req.method()).toBe('GET');
      ++reads;
      return route.fulfill({json:{items:reads===2?[service,service]:[reads<4?service:{...service,mode:'queue_only',mode_version:4}]}});
    }
    if(path==='/services/haircut/mode'){
      expect(req.method()).toBe('PATCH');
      writes.push(req.postDataJSON());
      if(writes.length===1)return route.fulfill({json:{...service,id:'wrong-service',mode:'appointment_only',mode_version:4}});
      if(writes.length===2)return route.fulfill({status:409,json:{code:'QUEUE_MODE_NEEDS_COUNTER',message:'Assign active staff.'}});
      return route.fulfill({json:{...service,mode:'queue_only',mode_version:4}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=configuration');
  const editor=page.getByRole('form',{name:'Sample haircut service mode'});
  const select=editor.getByLabel('Mode for Sample haircut');
  const save=editor.getByRole('button',{name:'Save service mode'});
  const check=editor.getByRole('button',{name:'Check current mode'});
  await select.selectOption('appointment_only');
  await save.click();
  await expect(editor.getByRole('alert')).toContainText('Could not confirm the save.');
  await expect(editor.getByText('Current mode not confirmed')).toBeVisible();
  await expect(editor.getByRole('status')).toHaveCount(0);
  await expect(save).toBeDisabled();
  await expect(check).toBeFocused();
  expect(await editor.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await editor.screenshot({path:info.outputPath('staff-mode-recovery-'+width+'.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(editor.getByRole('alert')).toContainText('Could not check the current mode.');
  await expect(check).toBeFocused();
  expect(writes).toHaveLength(1);
  await page.keyboard.press('Enter');
  await expect(select).toBeFocused();
  await expect(select).toHaveValue('hybrid');
  await expect(save).toBeDisabled();
  await select.selectOption('queue_only');
  await save.click();
  await expect(editor.getByRole('alert')).toContainText('Assign active staff to a counter');
  await expect(editor.getByText('Current mode: Appointments and walk-ins')).toBeVisible();
  await save.click();
  await expect(editor.getByRole('status')).toContainText('Service mode saved.');
  await expect(editor.getByText('Current mode: Walk-ins only')).toBeVisible();
  expect(writes).toEqual([{mode:'appointment_only',expected_version:3},{mode:'queue_only',expected_version:3},{mode:'queue_only',expected_version:3}]);
});
