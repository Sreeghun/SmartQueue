import {expect,test} from '@playwright/test';

for(const width of [320,390])test('service mode confirmation preserves keyboard focus at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:780});
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'mode-fixture',name:'Sample Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'mode-fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  let service={id:'haircut',name:'Sample haircut',duration_min:30,capacity:1,active:true,mode:'hybrid',mode_version:3};
  let finish;
  const response=new Promise(resolve=>{finish=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[service]}});
    if(path==='/services/haircut/mode'){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      writes.push(req.postDataJSON());
      await response;
      service={...service,mode:'appointment_only',mode_version:4};
      return route.fulfill({json:service});
    }
    return route.fulfill({json:[]});
  });
  try{
    await page.goto('/operations?tab=configuration');
    await page.addStyleTag({content:'html{font-size:150%!important}'});
    const editor=page.getByRole('form',{name:'Sample haircut service mode'});
    const select=editor.getByLabel('Mode for Sample haircut');
    await select.selectOption('appointment_only');
    await editor.getByRole('button',{name:'Save service mode'}).press('Enter');
    const pending=editor.getByRole('button',{name:'Saving…'});
    await expect(pending).toBeFocused();
    await expect(pending).toHaveAttribute('aria-disabled','true');
    await page.keyboard.press('Enter');
    await expect.poll(()=>writes.length).toBe(1);
    const other=page.getByLabel('Active business');
    if(width===390)await other.focus();
    finish();
    const notice=editor.getByRole('status');
    await expect(notice).toHaveText('Service mode saved.');
    await expect(width===320?notice:other).toBeFocused();
    await expect(editor.getByText('Current mode: Appointments only')).toBeVisible();
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(writes).toEqual([{mode:'appointment_only',expected_version:3}]);
  }finally{finish();await page.unrouteAll({behavior:'wait'});}
});
