import {expect,test} from '@playwright/test';

for(const [width,percentage] of [[320,200],[390,150],[1280,100]]){
  test(`Today opens the current business date after local midnight at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:860});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T18:29:59Z'));
    const tenant={id:'midnight-calendar',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'midnight-session',user_id:'calendar-staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
    const reads=[],writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        reads.push(url.searchParams.get('day'));
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html {font-size:${percentage}% !important;}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const days=calendar.getByRole('group',{name:'Choose business date'});
    const selected=days.getByRole('button',{pressed:true});
    await expect(selected).toHaveAccessibleName(/7 January 2030/);
    await expect(selected).toContainText('0 loaded');
    const today=calendar.getByRole('button',{name:'Today',exact:true});
    await today.focus();
    await page.clock.setFixedTime(new Date('2030-01-07T18:30:01Z'));
    await expect(selected).toHaveAccessibleName(/7 January 2030/);
    await expect(today).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(selected).toHaveAccessibleName(/8 January 2030/);
    await expect(selected).toContainText('0 loaded');
    await expect(today).toBeFocused();
    await expect(today).toHaveCSS('animation-name','none');
    expect((await today.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await days.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(reads).toEqual(['2030-01-07','2030-01-08']);
    expect(writes).toEqual([]);
    await calendar.screenshot({path:info.outputPath('calendar-after-local-midnight.png'),animations:'disabled'});
  });
}
