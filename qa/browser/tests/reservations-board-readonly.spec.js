import {expect,test} from '@playwright/test';

test('reservation review pauses on a failed board read while exact lookup remains readable',async({page},info)=>{
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  await page.setViewportSize({width:390,height:760});
  const tenant={id:'reservation-recovery-fixture',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'reservation-recovery-fixture',user_id:'reservation-staff',
    expires_at:new Date(now+3600000).toISOString(),can_use_operations:true,can_use_queue:false};
  const booking={id:'sample-booking',token_number:41,status:'confirmed',source:'reception',deadline:null,risk:'none',version:1,
    slot:{tenant_id:tenant.id,timezone:'Asia/Kolkata',professional:'Sample staff',service:'Sample appointment',
      starts_at:new Date(now+86400000).toISOString(),estimated_finish:new Date(now+88200000).toISOString()}};
  let boardReads=0,release,lookups=0;
  const outage=new Promise(resolve=>{release=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/reception-bookings'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(url.searchParams.has('token_number')){
        lookups++;
        expect(url.searchParams.get('token_number')).toBe('41');
        return route.fulfill({json:[booking]});
      }
      if(++boardReads===2){await outage;return route.fulfill({status:503,json:{message:'Temporary outage'}});}
      return route.fulfill({json:[booking]});
    }
    if(req.method()!=='GET')writes.push([path,req.method(),req.postDataJSON()]);
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=reservations');
  const panel=page.locator('#ops-bookings');
  const cancel=panel.getByRole('button',{name:'cancel',exact:true});
  await cancel.click();
  const dialog=page.getByRole('dialog',{name:'Cancel reservation'});
  const confirm=dialog.getByRole('button',{name:'Confirm cancellation'});
  await expect(dialog.getByRole('button',{name:'Keep reservation'})).toBeFocused();
  await expect(confirm).toBeEnabled();
  await page.clock.fastForward(21000);
  await expect.poll(()=>boardReads).toBe(2);
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByRole('status')).toContainText('Confirmation is paused.');
  await confirm.focus();
  await page.keyboard.press('Enter');
  expect(writes).toEqual([]);
  release();
  await expect(dialog.getByRole('status')).toContainText('Reservations are unavailable.');
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveCSS('cursor','not-allowed');
  await dialog.screenshot({path:info.outputPath('reservations-readonly-390.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole('heading',{name:'Bookings & service progress'})).toBeFocused();
  await expect(cancel).toBeDisabled();
  await expect(panel.getByRole('button',{name:'no show',exact:true})).toBeDisabled();
  await panel.getByRole('searchbox',{name:'Booking reference'}).fill('WF-0041');
  await panel.getByRole('button',{name:'Find booking'}).click();
  await expect(panel.getByText('1 matching booking.')).toBeVisible();
  await expect(panel.getByText(/Sample appointment/)).toBeVisible();
  await expect(cancel).toBeDisabled();
  await panel.getByRole('button',{name:'Clear lookup'}).click();
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect.poll(()=>boardReads).toBe(3);
  await expect(cancel).toBeEnabled();
  await expect(refresh).toBeFocused();
  await panel.getByRole('button',{name:'no show',exact:true}).click();
  const noShow=page.getByRole('dialog',{name:'Mark reservation as no-show'});
  await expect(noShow.getByRole('button',{name:'Confirm no-show'})).toBeEnabled();
  await noShow.getByRole('button',{name:'Keep reservation'}).click();
  await expect(panel.getByRole('button',{name:'no show',exact:true})).toBeFocused();
  expect(lookups).toBe(1);
  expect(writes).toEqual([]);
});
