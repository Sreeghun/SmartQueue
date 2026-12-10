import {expect,test} from '@playwright/test';

for(const width of [320,390]){
  test('calendar retries a failed date in place without borrowing old availability at '+width+'px',async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'calendar-recovery-fixture',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'calendar-recovery-fixture',user_id:'calendar-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const reads=[],writes=[];
    let fail,finish;
    const outage=new Promise(resolve=>{fail=resolve;});
    const recovery=new Promise(resolve=>{finish=resolve;});
    const interval=(day,branch)=>({
      id:'slot-'+day,tenant_id:tenant.id,professional:'Sample professional',service:'Sample consultation',
      service_id:'appointment-service',starts_at:day+'T09:00:00Z',duration_min:30,buffer_min:5,
      allocation:'appointment',published:true,available:true,timezone:tenant.timezone,branch_name:branch,
    });
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push([path,req.method()]);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const day=url.searchParams.get('day');
        reads.push([day,url.searchParams.get('offset')]);
        if(day==='2030-01-07')return route.fulfill({json:[interval(day,'Previous branch')]});
        expect(day).toBe('2030-01-08');
        if(reads.length===2){
          await outage;
          return route.fulfill({status:503,json:{message:'Temporary outage'}});
        }
        await recovery;
        return route.fulfill({json:[interval(day,'Current branch')]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=calendar');
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    await expect(calendar.getByText('Previous branch',{exact:true})).toBeVisible();
    await calendar.getByRole('button',{name:'Day grid'}).click();
    await calendar.getByLabel('Capacity').selectOption('appointment');
    const next=calendar.getByRole('button',{name:'Next day'});
    await next.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByText('Loading intervals for the selected date.')).toBeVisible();
    await expect(calendar.getByText('Previous branch',{exact:true})).toHaveCount(0);
    await expect(calendar.getByRole('button',{name:'Reserve at reception'})).toHaveCount(0);
    await expect(next).toBeFocused();
    fail();
    await expect(calendar.getByRole('alert')).toHaveText('Couldn’t load this date’s intervals.');
    await expect(calendar.getByText(/No loaded intervals/)).toHaveCount(0);
    expect(await calendar.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
    await calendar.screenshot({path:info.outputPath('calendar-recovery-'+width+'.png'),animations:'disabled'});
    const retry=calendar.getByRole('button',{name:'Retry selected date'});
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByText('Loading intervals for the selected date.')).toBeVisible();
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    finish();
    await expect(calendar.getByText('Current branch',{exact:true})).toBeVisible();
    await expect(calendar.getByText(/8 January 2030 · Asia\/Kolkata/)).toBeFocused();
    await expect(calendar.getByRole('button',{name:'Day grid'})).toHaveAttribute('aria-pressed','true');
    await expect(calendar.getByLabel('Capacity')).toHaveValue('appointment');
    expect(reads).toEqual([['2030-01-07','0'],['2030-01-08','0'],['2030-01-08','0']]);
    expect(writes).toEqual([]);
  });
}
