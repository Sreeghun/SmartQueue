import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`long service heading fits the queue shell during refresh at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:870});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'queue-long-service',name:'Sample studio',role:'owner',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'fixture-long-service',user_id:'synthetic-owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const service={id:'service-long',name:'SyntheticConsultationService'.repeat(4),active:true};
    const lane={id:'lane-long',service_id:service.id,business_date:'2030-01-08',status:'paused',version:2};
    let reads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:501,json:{}});}
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[service]}});
      if(path==='/queue/sessions'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        if(++reads===1)return route.fulfill({json:[lane]});
        await held;
        return route.fulfill({json:[]});
      }
      if(path.endsWith('/display'))return route.fulfill({json:{enabled:false,expires_at:null,stations:[]}});
      if(path.endsWith('/kiosk'))return route.fulfill({json:{enabled:false,expires_at:null}});
      return route.fulfill({json:[]});
    });
    await page.goto('/queue');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const summary=page.getByText('Service queue sessions',{exact:true});
    await summary.press('Enter');
    const panel=summary.locator('xpath=..');
    const refresh=panel.getByRole('button',{name:'Refresh sessions',exact:true});
    const resume=panel.getByRole('button',{name:'Resume session',exact:true});
    await expect(panel.getByRole('heading',{name:new RegExp(service.name)})).toBeVisible();
    await expect(resume).toBeEnabled();
    const verifyFit=async()=>{
      expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      const button=await refresh.boundingBox();
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.x).toBeGreaterThanOrEqual(0);
      expect(button.x+button.width).toBeLessThanOrEqual(width);
    };
    for(const label of ['Waiting-room display','Walk-in kiosk']){
      const nested=panel.getByText(label,{exact:true});
      await expect(nested).toBeVisible();
      await nested.press('Enter');
      await expect(nested.locator('xpath=..')).toHaveAttribute('open','');
      await verifyFit();
    }
    await refresh.press('Enter');
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeFocused();
    await expect(resume).toBeDisabled();
    await expect.poll(()=>reads).toBe(2);
    await page.keyboard.press('Enter');
    await verifyFit();
    release();
    await expect(panel.getByText('No open or paused queue sessions.',{exact:true})).toBeVisible();
    await expect(resume).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await verifyFit();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  });
}
