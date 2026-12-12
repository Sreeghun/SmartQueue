import {expect,test} from '@playwright/test';

for(const [width,text,accepted] of [[320,200,true],[390,175,false]]) {
  test(`queue session recovery distinguishes acceptance from an uncertain response at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'session-refresh-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'session-refresh-owner',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const service={id:'service-a',name:'Sample Consultation',active:true};
    const lane={id:'session-a',service_id:service.id,business_date:'2030-01-07',status:'open',version:2};
    let reads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[service]}});
      if(req.method()!=='GET'){
        writes.push({path:p,method:req.method(),body:req.postDataJSON()});
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        lane.status='paused';lane.version=3;
        return accepted?route.fulfill({json:lane}):route.fulfill({status:503,json:{message:'Unconfirmed fixture response.'}});
      }
      if(p==='/queue/sessions'){
        ++reads;
        if(accepted&&reads===2)return route.fulfill({status:503,json:{message:'Could not refresh fixture list.'}});
        if(reads===(accepted?3:2))await held;
        return route.fulfill({json:[lane]});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/queue');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('details').filter({has:page.getByText('Service queue sessions',{exact:true})});
    await panel.locator('summary').first().click();
    const pause=panel.getByRole('button',{name:'Pause session'});
    const resume=panel.getByRole('button',{name:'Resume session'});
    const refresh=panel.getByRole('button',{name:'Refresh sessions'});
    await expect(pause).toBeEnabled();
    expect(writes).toEqual([]);
    await pause.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status').filter({hasText:accepted
      ?'The server accepted the session change, but the current list could not be refreshed.'
      :'The session change could not be confirmed.'})).toBeVisible();
    await expect(panel.getByText('Queue session paused.',{exact:true})).toHaveCount(0);
    await expect(pause).toHaveCount(0);
    await expect(resume).toHaveCount(0);
    await expect(refresh).toBeFocused();
    expect(reads).toBe(accepted?2:1);

    await page.keyboard.press('Enter');
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeDisabled();
    await expect(panel.getByRole('status').filter({hasText:'Refreshing queue sessions.'})).toBeVisible();
    await page.keyboard.press('Enter');
    expect(writes).toEqual([{path:'/queue/sessions/session-a',method:'PATCH',body:{action:'pause',expected_version:2}}]);
    release();
    await expect(resume).toBeEnabled();
    await expect(panel.getByText('Queue sessions refreshed. Check the current status before making another change.')).toBeVisible();
    await expect(refresh).toBeFocused();
    expect(reads).toBe(accepted?3:2);
    expect(writes).toHaveLength(1);
    const box=await refresh.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
