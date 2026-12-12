import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`counter settings pause changes during refresh at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'refresh-counter-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'refresh-counter-session',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const staffA={user_id:'aea220b0-6645-4b6c-81aa-19601327fd2a',role:'counter_staff'};
    const staffB={user_id:'bfa220b0-6645-4b6c-81aa-19601327fd2a',role:'counter_staff'};
    const row={id:'sample-front-desk',name:'Extended consultation front desk',service_id:'service-a',assigned_user_ids:[]};
    const writes=[];
    let counterReads=0,staffReads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[{id:'service-a',name:'Sample consultation',active:true}]}});
      if(p==='/queue/counters'||p==='/queue/counter-staff'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      }
      if(p==='/queue/counters'){
        if(++counterReads===2){await held;return route.fulfill({status:503,json:{message:'Counters temporarily unavailable.'}});}
        return route.fulfill({json:[row]});
      }
      if(p==='/queue/counter-staff')return route.fulfill({json:[++staffReads===1?staffA:staffB]});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=service-counters');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#service-counters');
    const refresh=panel.getByRole('button',{name:'Refresh counters'});
    const create=panel.getByRole('button',{name:'Create counter'});
    const assign=panel.getByRole('button',{name:'Assign staff'});
    const member=panel.getByLabel('Staff for '+row.name);
    await member.selectOption(staffA.user_id);
    await expect(assign).toBeEnabled();
    await expect(create).toBeEnabled();
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeDisabled();
    await expect(panel.getByRole('status')).toContainText('Changes are paused until this check finishes.');
    await expect(member).toBeDisabled();
    await expect(assign).toBeDisabled();
    await expect(create).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect.poll(()=>[counterReads,staffReads]).toEqual([2,2]);
    expect(writes).toEqual([]);
    release();
    await expect(panel.getByText('Counter data unavailable.')).toBeVisible();
    await expect(member).toHaveCount(0);
    await expect(refresh).toBeEnabled();
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toHaveText('Counters and staff refreshed. Review the current lists before making changes.');
    await expect(refresh).toBeFocused();
    await expect(member).toHaveValue('');
    await expect(member.locator('option[value="'+staffB.user_id+'"]')).toHaveCount(1);
    await expect(member.locator('option[value="'+staffA.user_id+'"]')).toHaveCount(0);
    expect([counterReads,staffReads]).toEqual([3,3]);
    expect(writes).toEqual([]);
    const box=await refresh.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
