import {expect,test} from '@playwright/test';

for(const scenario of [{width:320,motion:'no-preference'},{width:390,motion:'reduce'}]){
  test(`confirmed receipt cue respects validation and motion at ${scenario.width}px`,async({page},info)=>{
    await page.setViewportSize({width:scenario.width,height:850});
    await page.emulateMedia({reducedMotion:scenario.motion});
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const session={session_id:'single-confirm-session',user_id:'customer',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:false,can_use_queue:false};
    const begins=day+'T10:00:00Z',finishes=day+'T10:30:00Z';
    const slot={id:'morning',tenant_id:'sample-studio',service_id:'sample-service',business:'Sample Studio',
      category:'salon',timezone:'UTC',professional:'Sample stylist',specialty:'Hair',service:'Haircut',
      duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
      starts_at:begins,ends_at:finishes,estimated_start:begins,estimated_finish:finishes,upper_finish:finishes};
    const booking={id:'booking-verified',status:'confirmed',token_number:31,version:1,source:'self',risk:'none',deadline:null,slot};
    const writes=[];
    let saved=false;
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/account/dependents')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/catalog')return route.fulfill({json:saved?[]:[slot]});
      if(path==='/schedule/bookings'){
        if(req.method()==='GET')return route.fulfill({json:saved?[booking]:[]});
        writes.push({key:req.headers()['idempotency-key'],body:req.postDataJSON()});
        if(writes.length===1)return route.fulfill({status:201,json:{...booking,slot:{...slot,tenant_id:'different-studio'}}});
        saved=true;
        return route.fulfill({status:201,json:booking});
      }
      if(path.includes('/waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
    await page.addStyleTag({content:'html {font-size:125% !important;}'});
    await page.getByRole('button',{name:'Explore availability'}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    await dialog.getByRole('button',{name:/Sample stylist.*Haircut/}).click();
    const action=dialog.getByRole('button',{name:'Confirm appointment',exact:true});
    await action.click();
    const message=page.getByRole('status').filter({hasText:'Booking confirmed. Your appointment is now in My bookings.'});
    await expect(dialog.getByText('Booking could not be confirmed. Retry with the same request.')).toBeVisible();
    await expect(message).toHaveCount(0);
    await expect(page.locator('#my-bookings').getByText('WF-0031')).toHaveCount(0);
    await action.click();
    await expect(dialog).not.toBeVisible();
    await expect(message).toBeVisible();
    const cue=message.locator('..');
    const icon=message.locator('svg');
    if(scenario.motion==='reduce')await expect(icon).toHaveCSS('animation-name','none');
    else await expect(icon).toHaveCSS('animation-name',/verified-check/);
    await expect(icon).toHaveAttribute('aria-hidden','true');
    await expect.poll(()=>cue.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    const history=cue.getByRole('link',{name:'View My bookings'});
    await history.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#my-bookings$/);
    await expect(page.locator('#my-bookings').getByText('WF-0031')).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[0].key).toMatch(/^[a-f0-9-]{36}$/);
    expect(writes[1]).toEqual(writes[0]);
    if(scenario.width===390)await cue.screenshot({path:info.outputPath('verified-booking-confirmation.png'),animations:'disabled'});
  });
}
