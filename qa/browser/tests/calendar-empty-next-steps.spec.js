import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`calendar offers a scoped next step for empty date and later page at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'calendar-empty-studio',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'calendar-empty-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const rows=Array.from({length:100},(_,i)=>({
      id:'unavailable-interval-'+i,professional:'Sample professional',service:'Sample consultation',
      starts_at:'2030-01-08T09:00:00Z',allocation:'appointment',available:false,published:true,duration_min:30,buffer_min:0,
    }));
    const reads=[],writes=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const date=url.searchParams.get('day'),offset=Number(url.searchParams.get('offset')??'0');
        reads.push({date,offset});
        if(date==='2030-01-08'&&offset===0){
          await held;
          return route.fulfill({json:rows});
        }
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const capacity=calendar.getByLabel('Capacity');
    await capacity.selectOption('appointment');
    const view=calendar.getByRole('button',{name:width===320?'Week overview':'Day grid'});
    if(width===390)await view.click();
    await expect(view).toHaveAttribute('aria-pressed','true');
    const nextDate=calendar.getByRole('button',{name:'Check next date'});
    const previous=calendar.getByRole('button',{name:'Back to previous page'});
    const checkFit=async button=>{
      const box=await button.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
      expect(await calendar.evaluate(node=>node.scrollWidth<=node.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    };
    await expect(calendar.getByText('No loaded intervals for this date.')).toBeVisible();
    await expect(previous).toHaveCount(0);
    await checkFit(nextDate);
    await nextDate.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByText('Loading intervals for the selected date.')).toBeVisible();
    await expect(nextDate).toHaveCount(0);
    const date=calendar.getByText(/8 January 2030 · Asia\/Kolkata/);
    await expect(date).toBeFocused();
    await expect(date).toBeInViewport();
    release();
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    await expect(capacity).toHaveValue('appointment');
    await expect(view).toHaveAttribute('aria-pressed','true');

    const nextPage=calendar.getByRole('button',{name:'Next intervals'});
    await nextPage.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByText('No intervals on this page. Check an earlier page.')).toBeVisible();
    await expect(nextDate).toHaveCount(0);
    await checkFit(previous);
    await previous.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    await expect(date).toBeFocused();
    await expect(capacity).toHaveValue('appointment');
    await expect(view).toHaveAttribute('aria-pressed','true');
    expect(reads).toEqual([{date:'2030-01-07',offset:0},{date:'2030-01-08',offset:0},
      {date:'2030-01-08',offset:100},{date:'2030-01-08',offset:0}]);
    expect(writes).toEqual([]);
  });
}
