import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`a timed-out counter roster stays locked until a fresh read at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.clock.install({time:new Date('2030-01-07T12:00:00Z')});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'counter-timeout-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'counter-timeout-session',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const counter=(id,name)=>({id,name,service_id:'service-a',assigned_user_ids:[]});
    const staff={user_id:'aea220b0-6645-4b6c-81aa-19601327fd2a',role:'counter_staff'};
    let counterReads=0,staffReads=0,release,oldFinished;
    const hold=new Promise(resolve=>{release=resolve;});
    const oldDone=new Promise(resolve=>{oldFinished=resolve;});
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[{id:'service-a',name:'Sample consultation',active:true}]}});
      if(path==='/queue/counters'||path==='/queue/counter-staff'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      }
      if(path==='/queue/counter-staff'){
        staffReads++;
        return route.fulfill({json:[staff]});
      }
      if(path==='/queue/counters'){
        const attempt=++counterReads;
        if(attempt===2){
          await hold;
          try{await route.fulfill({json:[counter('late','Late counter that must not return')]});}
          catch{/* Client aborted the timed-out read. */}
          finally{oldFinished();}
          return;
        }
        if(attempt===3)return route.fulfill({status:503,json:{message:'Still temporarily unavailable.'}});
        return route.fulfill({json:[attempt===1?counter('old','Previously loaded appointment counter'):
          counter('new','Current appointment counter')]});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=service-counters');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#service-counters');
    const refresh=panel.getByRole('button',{name:'Refresh counters'});
    const assign=panel.getByRole('button',{name:'Assign staff'});
    const create=panel.getByRole('button',{name:'Create counter'});
    const old=panel.getByRole('heading',{name:'Previously loaded appointment counter'});
    const late=panel.getByRole('heading',{name:'Late counter that must not return'});
    await expect(old).toBeVisible();
    await expect(assign).toBeEnabled();
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>[counterReads,staffReads]).toEqual([2,2]);
    await expect(refresh).toBeDisabled();
    await expect(assign).toBeDisabled();
    await expect(create).toBeDisabled();
    await page.clock.fastForward(10_001);
    const error=panel.getByRole('alert');
    await expect(error).toContainText('Counter refresh timed out. Changes stay paused.');
    await expect(refresh).toBeEnabled();
    await expect(refresh).toBeFocused();
    await expect(old).toHaveCount(0);
    await expect(assign).toHaveCount(0);
    await expect(create).toHaveCount(0);

    await page.keyboard.press('Enter');
    await expect(error).toContainText('Still temporarily unavailable.');
    release();
    await oldDone;
    await expect(late).toHaveCount(0);
    await expect(assign).toHaveCount(0);
    await expect(refresh).toBeFocused();
    expect([counterReads,staffReads]).toEqual([3,3]);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('heading',{name:'Current appointment counter'})).toBeVisible();
    await expect(assign).toBeEnabled();
    await expect(create).toBeEnabled();
    await expect(refresh).toBeFocused();
    expect([counterReads,staffReads]).toEqual([4,4]);
    expect(writes).toEqual([]);
    const box=await refresh.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
