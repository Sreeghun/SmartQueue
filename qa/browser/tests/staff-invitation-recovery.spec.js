import {expect,test} from '@playwright/test';

for (const [width, size] of [[320,200],[390,150]]) {
  test(`uncertain invitation requires operator review at ${width}px`,async ({page},info)=>{
    await page.setViewportSize({width,height:870});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install();
    const tenant={id:'fixture-studio',name:'Sample Studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'fixture-session',user_id:'fixture-owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const invite={id:'9dd1a2ae-b321-4e6b-9358-325916fa2a93',tenant_id:tenant.id,business:tenant.name,
      role:'receptionist',status:'pending',expires_at:'2099-02-01T00:00:00Z'};
    let writes=0,reads=0,finishWrite;
    const stalled=new Promise(resolve=>{finishWrite=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path.startsWith('/staff/')){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      }
      if(path==='/staff/invitations'&&req.method()==='POST'){
        writes++;
        expect(req.postDataJSON()).toEqual({channel:'email',identifier:'synthetic@example.test',role:'receptionist'});
        if(width===320){
          await stalled;
          return route.fulfill({status:201,json:invite}).catch(()=>{});
        }
        return route.fulfill({status:201,json:{...invite,role:'manager'}});
      }
      if(path==='/staff/invitations'){
        reads++;
        return route.fulfill({json:reads===1?[]:[reads===2?{...invite,tenant_id:'neighbor'}:invite]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=staff-access');
    await page.addStyleTag({content:`html{font-size:${size}% !important;}`});
    const panel=page.locator('#staff-access');
    const create=panel.getByRole('button',{name:'Create invitation'});
    await expect(create).toBeEnabled();
    await panel.getByRole('textbox',{name:'Staff identity'}).fill('synthetic@example.test');
    await create.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>writes).toBe(1);
    if(width===320)await page.clock.fastForward(10_001);
    const review=panel.getByRole('region',{name:'Invitation outcome check'});
    const refresh=review.getByRole('button',{name:'Check pending invitations'});
    await expect(refresh).toBeFocused();
    await expect(create).toBeDisabled();
    await expect(panel.getByRole('textbox',{name:'Staff identity'})).toHaveValue('');
    expect([writes,reads]).toEqual([1,1]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if(width===390)await review.screenshot({path:info.outputPath('staff-invitation-recovery.png'),animations:'disabled'});
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('alert').last()).toContainText('Pending invitations could not be verified');
    await expect(create).toBeDisabled();
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Space');
    await expect(panel.getByRole('status')).toContainText('Pending invitations refreshed');
    await expect(panel.getByRole('heading',{name:'Staff access',exact:true})).toBeFocused();
    await expect(create).toBeEnabled();
    await expect(panel.getByText(/Ref 9dd1a2ae/)).toBeVisible();
    await expect(panel.getByText(/Invitation created/)).toHaveCount(0);
    finishWrite();
    await page.unrouteAll({behavior:'wait'});
    expect([writes,reads]).toEqual([1,3]);
  });
}
