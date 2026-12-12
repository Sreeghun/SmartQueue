import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[768,150],[1280,125]]) {
  test(`rolling resume reviews the exact saved policy and rejects a changed rule at ${width}px`, async ({page}) => {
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
      buffer_min:10,walk_in_every:4,horizon_days:31,closed_dates:['2030-01-08'],active:false,next_refresh_at:'2030-01-08T12:00:00Z',
      created:0,existing:3,conflicts:0,skipped_days:0};
    const changed={...original,horizon_days:27,opens:'08:00:00',first_date:'2030-01-09',
      weekdays:[1,3],closed_dates:['2030-01-10']};
    const neighbor={...original,id:'rule-b',professional_id:other.id,horizon_days:55};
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
    const resume=first.getByRole('button',{name:'Resume generation'});
    const review=panel.getByRole('region',{name:'Review generation change'});
    const confirm=review.getByRole('button',{name:'Confirm resume'});
    await resume.focus();
    await page.keyboard.press('Enter');
    await expect(review.getByRole('button',{name:'Keep current rule'})).toBeFocused();
    await expect(review).toContainText('Mon, Tue, Wed, Thu, Fri · 09:00–17:00 (Asia/Kolkata)');
    await expect(review).toContainText('2030-01-07 · 31 days');
    await expect(review).toContainText('No scheduled break · 10 min buffer');
    await expect(review).toContainText('Every 4 intervals, one is reserved for walk-ins');
    await expect(review).toContainText('2030-01-08');
    await expect(review).not.toContainText('55 days');
    await expect(confirm).toBeEnabled();
    expect(writes).toEqual([]);
    const box=await confirm.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await review.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    rows=[changed,neighbor];
    await panel.getByRole('button',{name:'Refresh rules'}).click();
    await expect(review.getByText('This rule changed. Close the review and check the current rule.')).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(review).toContainText('2030-01-07 · 31 days');
    await review.getByRole('button',{name:'Keep current rule'}).click();
    await resume.click();
    await expect(review).toContainText('Tue, Thu · 08:00–17:00 (Asia/Kolkata)');
    await expect(review).toContainText('2030-01-09 · 27 days');
    await expect(review).toContainText('2030-01-10');
    await expect(confirm).toBeEnabled();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  });
}
