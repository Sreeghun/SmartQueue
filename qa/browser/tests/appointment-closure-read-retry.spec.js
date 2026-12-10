import {expect,test} from '@playwright/test';

for(const width of [320,1280]){
  test(`closure read retry preserves keyboard focus and never changes a date at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    const tenant={id:'closure-retry-business',name:'Sample Studio',status:'active',role:'owner',timezone:'UTC'};
    const session={session_id:'closure-retry-session',user_id:'closure-owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    let reads=0;
    const writes=[];
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/schedule/appointment-closures'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        reads++;
        if(reads===2)await pending;
        if(reads===1||reads===3)return route.fulfill({status:503,json:{message:'Closure dates could not be loaded.'}});
        return route.fulfill({json:{days:[reads===2?'2099-04-05':'2099-04-06'],timezone:'UTC'}});
      }
      if(['/services','/branches','/resources'].includes(path))return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=configuration');
    await page.getByText('Appointment closures',{exact:true}).click();
    const card=page.locator('details').filter({has:page.getByText('Appointment closures',{exact:true})});
    await expect(card.getByRole('alert')).toHaveText('Closure dates could not be loaded.');
    const retry=card.getByRole('button',{name:'Refresh appointment closures'});
    await expect(retry).toBeVisible();
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('status')).toHaveText('Refreshing appointment closures.');
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    release();
    await expect(card.getByRole('button',{name:'Reopen 2099-04-05'})).toBeVisible();
    await expect(retry).toBeFocused();
    expect(reads).toBe(2);
    await page.keyboard.press('Enter');
    await expect(card.getByRole('alert')).toHaveText('Closure dates could not be loaded.');
    await expect(card.getByRole('button',{name:'Reopen 2099-04-05'})).toHaveCount(0);
    await expect(card.getByLabel(/Close appointment date/)).toHaveCount(0);
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(card.getByRole('button',{name:'Reopen 2099-04-06'})).toBeVisible();
    await expect(retry).toBeFocused();
    await expect.poll(()=>card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
    if(width===320)await card.screenshot({path:info.outputPath('appointment-closures-recovered.png'),animations:'disabled'});
  });
}
