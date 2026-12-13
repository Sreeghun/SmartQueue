import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]])for(const moveFocus of [false,true]){
  test(`staff kiosk stop ${moveFocus?'keeps deliberate focus elsewhere':'returns focus to status check'} at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'kiosk-stop-fixture',name:'Sample studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'fixture-kiosk-stop',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const service={id:'fixture-service',name:'SyntheticLongConsultation'.repeat(4),active:true};
    const lane={id:'fixture-queue-lane',service_id:service.id,business_date:'2030-01-07',status:'open',version:1};
    const methods=[],otherWrites=[];
    let finish;
    const held=new Promise(resolve=>{finish=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path===`/queue/sessions/${lane.id}/kiosk`){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        methods.push(req.method());
        if(req.method()==='GET')return route.fulfill({json:{enabled:true,expires_at:'2030-01-07T12:10:00Z'}});
        expect(req.method()).toBe('DELETE');
        await held;
        return route.fulfill({json:{enabled:false,expires_at:null}});
      }
      if(req.method()!=='GET'){otherWrites.push([req.method(),path]);return route.fulfill({status:409,json:{}});}
      const prepared={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[service]},'/queue/sessions':[lane]};
      return route.fulfill({json:prepared[path]??[]});
    });
    try{
      await page.goto('/queue');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const summary=page.getByText('Walk-in kiosk',{exact:true});
      await page.getByText('Service queue sessions',{exact:true}).press('Enter');
      await summary.press('Enter');
      const panel=summary.locator('xpath=..');
      const check=panel.getByRole('button',{name:'Check kiosk'});
      const stop=panel.getByRole('button',{name:'Stop kiosk'});
      expect(methods).toEqual([]);
      await check.press('Enter');
      await expect(panel.getByText('Kiosk is active. Checking status does not reveal its link.')).toBeVisible();
      await stop.press('Enter');
      await expect.poll(()=>methods.slice()).toEqual(['GET','DELETE']);
      await expect(stop).toBeDisabled();
      await expect(stop).toBeFocused();
      await page.keyboard.press('Enter');
      const other=page.getByRole('button',{name:'Refresh sessions'});
      if(moveFocus){await other.focus();await expect(other).toBeFocused();}
      finish();
      await expect(panel.getByRole('status')).toHaveText('Kiosk check-in stopped.');
      await expect(stop).toHaveCount(0);
      await expect(moveFocus?other:check).toBeFocused();
      await expect(panel.getByRole('link',{name:'Open kiosk'})).toHaveCount(0);
      expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      expect(methods).toEqual(['GET','DELETE']);
      expect(otherWrites).toEqual([]);
    }finally{finish();await page.unrouteAll({behavior:'wait'});}
  });
}
