import {expect,test} from '@playwright/test';

for(const width of [320,390])test('keyboard reserve lookup reaches the reviewed ticket at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:720});
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'review-tenant',name:'Synthetic studio',timezone:'Asia/Kolkata',status:'active',role:'counter_staff'};
  const session={session_id:'review-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:false,can_use_queue:true};
  const station={id:'sample-counter',name:'Synthetic counter',service:'Consultation',session_id:'sample-lane',
    session_status:'open',waiting:1,next_token:{id:'sample-ticket',number:81,version:1},active:null};
  const added={...station,id:'added-counter',name:'Second synthetic counter',session_id:'added-lane',
    next_token:{id:'second-ticket',number:82,version:1}};
  let assigned=[station],reads=0,counterReads=0,release;
  let wait=true;
  const gate=new Promise(resolve=>{release=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET'){writes.push(endpoint);return route.fulfill({status:500,json:{}});}
    if(endpoint==='/queue/sessions/sample-lane/dispatch-options'){
      reads++;
      if(wait)await gate;
      return route.fulfill({json:{counters:[{id:station.id}],slots:[{id:'reserve',professional:'Sample professional',starts_at:'2030-01-01T12:00:00Z'}],timezone:tenant.timezone}});
    }
    if(endpoint==='/queue/my-counters'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      counterReads++;
      return route.fulfill({json:assigned});
    }
    const data={'/auth/web/session':session,'/tenants':{items:[tenant]}}[endpoint];
    return route.fulfill(data?{json:data}:{status:404,json:{}});
  });
  try {
    await page.goto('/queue');
    await page.addStyleTag({content:'html{font-size:150%!important}'});
    const find=page.getByRole('button',{name:'Find walk-in reserves'});
    await find.press('Enter');
    await expect.poll(()=>reads).toBe(1);
    await expect(find).toBeFocused();
    await expect(find).toHaveAttribute('aria-disabled','true');
    await page.keyboard.press('Enter');
    wait=false;
    release();
    const review=page.getByRole('heading',{name:'Review reserve for WF-0081'});
    await expect(review).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Walk-in reserve')).toBeFocused();
    await expect(page.getByRole('button',{name:'Call WF-0081'})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await review.locator('..').screenshot({path:info.outputPath('synthetic-reserve-review.png'),animations:'disabled'});
    const reserve=page.getByLabel('Walk-in reserve');
    await reserve.selectOption('reserve');
    expect(writes).toEqual([]);
    const priorCounterReads=counterReads;
    assigned=[station,added];
    const refresh=page.getByRole('button',{name:'Refresh counters'});
    await refresh.press('Enter');
    const other=page.getByRole('region',{name:added.name,exact:true});
    await expect(other.getByText('WF-0082',{exact:true})).toBeVisible();
    await expect(other.getByRole('button',{name:'Find walk-in reserves'})).toBeEnabled();
    await expect(other.getByRole('button',{name:'Call WF-0082'})).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await expect(review).toBeVisible();
    await expect(reserve).toHaveValue('reserve');
    await expect(page.getByRole('button',{name:'Call WF-0081'})).toBeEnabled();
    expect(counterReads).toBe(priorCounterReads+1);
    expect(reads).toBe(1);
    expect(writes).toEqual([]);
  }finally{release();await page.unrouteAll({behavior:'wait'});}
});
