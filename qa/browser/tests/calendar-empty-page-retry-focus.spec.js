import {expect,test} from '@playwright/test';

// Matching full-route gate for the failed read -> verified empty keyboard case.
for(const [width,text] of [[320,200],[390,175]]) {
  test(`calendar empty page retry restores the date summary at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-08T04:00:00Z'));
    const day='2030-01-08';
    const tenant={id:'calendar-empty-retry',name:'Sample studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'fixture-empty-retry',user_id:'synthetic-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const intervals=Array.from({length:100},(_,i)=>({id:`slot-${i}`,professional:'Sample practitioner',
      service:'Synthetic visit',starts_at:day+'T06:30:00Z',allocation:'appointment',available:true,published:true,
      duration_min:30,buffer_min:0}));
    const offsets=[],writes=[];
    let finishRetry;
    const heldRetry=new Promise(resolve=>{finishRetry=resolve;});
    let secondPageReads=0;
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:501,json:{}});}
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path!=='/schedule/slots')return route.fulfill({json:[]});
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(url.searchParams.get('day')).toBe(day);
      const offset=Number(url.searchParams.get('offset')??0);
      offsets.push(offset);
      if(offset===0)return route.fulfill({json:intervals});
      expect(offset).toBe(100);
      if(++secondPageReads===1)return route.fulfill({status:503,json:{message:'Synthetic outage'}});
      await heldRetry;
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const summary=calendar.getByText(/8 January 2030 · Asia\/Kolkata/);
    const next=calendar.getByRole('button',{name:'Next intervals'});
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    await next.press('Enter');
    await expect(calendar.getByRole('alert')).toContainText('Couldn’t load this date’s intervals.');
    const retry=calendar.getByRole('button',{name:'Retry selected date'});
    await retry.press('Enter');
    await expect(retry).toBeDisabled();
    await expect.poll(()=>offsets.slice()).toEqual([0,100,100]);
    await page.keyboard.press('Enter');
    expect(offsets).toEqual([0,100,100]);
    finishRetry();
    const back=calendar.getByRole('button',{name:'Back to previous page'});
    await expect(back).toBeVisible();
    await expect(summary).toBeFocused();
    await page.keyboard.press('Enter');
    expect(offsets).toEqual([0,100,100]);
    expect(await calendar.evaluate(el=>el.scrollWidth<=el.clientWidth&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await back.press('Enter');
    await expect(calendar.getByRole('listitem')).toHaveCount(100);
    expect(offsets).toEqual([0,100,100,0]);
    expect(writes).toEqual([]);
  });
}
