import {expect,test} from '@playwright/test';

for(const [width,percentage] of [[320,200],[390,150],[1280,100]]){
  test(`lost staff removal response requires a fresh roster at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:860});
    await page.emulateMedia({reducedMotion:'reduce'});
    const staff={user_id:'synthetic-manager',role:'manager',status:'active'};
    const tenant={id:'synthetic-studio',name:'Sample Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'synthetic-session',user_id:'synthetic-owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    let writes=0,reads=0,failRoster=true;
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path.startsWith('/staff/')){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      }
      if(path==='/staff/members'){
        reads++;
        if(writes&&failRoster)return route.fulfill({status:503,json:{message:'Staff list unavailable.'}});
        return route.fulfill({json:[staff]});
      }
      if(path==='/staff/members/synthetic-manager/revoke'){
        expect(req.method()).toBe('POST');
        writes++;
        return route.abort('timedout');
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=staff-access');
    await page.addStyleTag({content:`html {font-size:${percentage}% !important;}`});
    const panel=page.locator('#staff-access');
    const revoke=panel.getByRole('button',{name:'Revoke access',exact:true});
    await expect(revoke).toBeEnabled();
    page.once('dialog',dialog=>dialog.accept());
    await revoke.focus();
    await page.keyboard.press('Enter');
    const recovery=panel.getByRole('region',{name:'Removal outcome check'});
    const check=recovery.getByRole('button',{name:'Check staff access'});
    await expect(recovery.getByRole('alert')).toContainText('Removal could not be confirmed');
    await expect(check).toBeFocused();
    await expect(revoke).toBeDisabled();
    await expect(check).toHaveCSS('animation-name','none');
    expect((await check.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect([reads,writes]).toEqual([1,1]);
    await recovery.screenshot({path:info.outputPath('staff-revocation-recovery.png'),animations:'disabled'});
    await page.keyboard.press('Enter');
    await expect(panel.getByText('Staff list unavailable.',{exact:true})).toBeVisible();
    await expect(check).toBeFocused();
    await expect(revoke).toHaveCount(0);
    expect([reads,writes]).toEqual([2,1]);
    failRoster=false;
    await page.keyboard.press('Space');
    await expect(panel.getByRole('status')).toContainText('Review the roster and recent audit');
    await expect(panel.getByRole('heading',{name:'Staff access',exact:true})).toBeFocused();
    await expect(revoke).toBeEnabled();
    expect([reads,writes]).toEqual([3,1]);
    await expect(panel.getByText('Staff access removed.')).toHaveCount(0);
  });
}
