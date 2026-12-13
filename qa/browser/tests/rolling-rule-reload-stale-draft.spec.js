import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`rolling editor reloads only the chosen saved rule at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'rolling-reload-studio',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'rolling-reload-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const professional={id:'professional-a',name:'Sample clinician',active:true};
    const other={id:'professional-b',name:'Other clinician',active:true};
    const service={id:'service-a',name:'Sample consultation',active:true,duration_min:30};
    const original={id:'rule-a',branch_id:null,resource_id:null,professional_id:professional.id,service_id:service.id,
      first_date:'2030-01-07',opens:'09:00:00',closes:'17:00:00',weekdays:[0,1,2,3,4],break_start:null,break_end:null,
      buffer_min:10,walk_in_every:4,horizon_days:31,closed_dates:[],active:true,next_refresh_at:'2030-01-08T12:00:00Z',
      created:0,existing:3,conflicts:0,skipped_days:0};
    const changed={...original,horizon_days:27,opens:'08:00:00',first_date:'2030-01-09',
      weekdays:[1,3],closed_dates:['2030-01-10']};
    const neighbor={...original,id:'rule-b',professional_id:other.id,horizon_days:55,active:false,opens:'11:00:00',closed_dates:['2030-01-15']};
    let rows=[original,neighbor],reads=0;
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[service]}});
      if(path==='/schedule/professionals')return route.fulfill({json:[professional,other]});
      if(path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
      if(path==='/schedule/recurring'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        ++reads;
        return route.fulfill({json:rows});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=rolling-schedules');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#recurring-schedule');
    const first=panel.locator('article').filter({hasText:'Sample clinician · Sample consultation'});
    await first.getByRole('button',{name:'Edit rule'}).click();
    const editor=panel.locator('form').filter({has:page.getByRole('heading',{name:'Revise future generation'})});
    const title=editor.getByRole('heading',{name:'Revise future generation'});
    const windowDays=editor.getByLabel('Rolling window (days)');
    const opens=editor.getByLabel('Opens',{exact:true});
    const closures=editor.getByLabel(/Closure dates/);
    const save=editor.getByRole('button',{name:'Save future policy'});
    const reload=editor.getByRole('button',{name:'Load saved rule and discard this draft'});
    const refresh=panel.getByRole('button',{name:'Refresh rules'});
    await expect(editor.getByText('Editing Sample clinician · Sample consultation')).toBeVisible();
    await windowDays.fill('42');
    await opens.fill('10:00');
    await closures.fill('2030-01-11');
    rows=[changed,neighbor];
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('status').filter({hasText:'The saved rule changed.'})).toBeVisible();
    await expect(save).toBeDisabled();
    await expect(windowDays).toHaveValue('42');
    await expect(opens).toHaveValue('10:00');
    await expect(closures).toHaveValue('2030-01-11');
    const box=await reload.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(writes).toEqual([]);

    await reload.focus();
    await page.keyboard.press('Enter');
    await expect(title).toBeFocused();
    await expect(windowDays).toHaveValue('27');
    await expect(opens).toHaveValue('08:00');
    await expect(editor.getByLabel('First date')).toHaveValue('2030-01-09');
    await expect(closures).toHaveValue('2030-01-10');
    await expect(editor.getByText('Editing Sample clinician · Sample consultation')).toBeVisible();
    await expect(reload).toHaveCount(0);
    await expect(save).toBeEnabled();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);

    rows=[neighbor];
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(editor.getByRole('status').filter({hasText:'This rule is no longer in the current list.'})).toBeVisible();
    await expect(windowDays).toHaveValue('27');
    await expect(reload).toHaveCount(0);
    await expect(save).toBeDisabled();
    expect(reads).toBe(3);
    expect(writes).toEqual([]);

    await editor.getByRole('button',{name:'Cancel edit'}).press('Enter');
    await expect(panel.getByRole('heading',{name:'New recurring rule'})).toBeVisible();
    const otherRow=panel.locator('article').filter({hasText:'Other clinician · Sample consultation'});
    await otherRow.getByRole('button',{name:'Edit rule'}).press('Enter');
    await expect(editor.getByText('Editing Other clinician · Sample consultation')).toBeVisible();
    await expect(windowDays).toHaveValue('55');
    await expect(opens).toHaveValue('11:00');
    await expect(closures).toHaveValue('2030-01-15');
    await expect(otherRow.getByText(/Stopped · existing intervals remain/)).toBeVisible();
    const resume=otherRow.getByRole('button',{name:'Resume generation'});
    await resume.press('Enter');
    const keep=panel.getByRole('button',{name:'Keep current rule'});
    await expect(keep).toBeFocused();
    await expect(keep).toBeInViewport();
    await expect(panel.getByRole('button',{name:'Confirm resume'})).toBeVisible();
    await keep.press('Escape');
    await expect(resume).toBeFocused();
    await expect(panel.getByRole('button',{name:'Confirm resume'})).toHaveCount(0);
    await expect(otherRow.getByText(/Stopped · existing intervals remain/)).toBeVisible();
    expect(reads).toBe(3);
    expect(writes).toEqual([]);
  });
}
