import {expect,test} from '@playwright/test';

for(const [width,size] of [[320,200],[390,150]]){
  test(`timed-out closure cannot show success or enable a second write at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:880});
    await page.emulateMedia({reducedMotion:'reduce'});
    const zone='Asia/Kolkata',day='2099-06-16',writes=[];
    let reads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:{session_id:'fixture-session',user_id:'fixture-owner',
        expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true}});
      if(path==='/tenants')return route.fulfill({json:{items:[{id:'fixture-tenant',name:'Sample Studio',status:'active',role:'owner',timezone:zone}]}});
      if(path==='/schedule/appointment-closures'){
        if(req.method()==='GET'){
          reads++;
          return route.fulfill({json:{days:reads===1?[]:reads===2?['2099-02-30']:[day],timezone:zone}});
        }
        writes.push(req.postDataJSON());
        await held;
        return route.fulfill({json:{day,closed:true}});
      }
      if(['/services','/branches','/resources'].includes(path))return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/operations?tab=configuration');
      await page.addStyleTag({content:`html{font-size:${size}%!important}`});
      const summary=page.locator('summary').filter({hasText:'Appointment closures'});
      await summary.click();
      const card=page.locator('details').filter({has:summary});
      await card.getByLabel(/Close appointment date/).fill(day);
      await card.getByRole('button',{name:'Review date closure'}).click();
      const review=card.getByRole('region',{name:'Review closure'});
      await review.getByRole('button',{name:'Confirm closure'}).focus();
      await page.keyboard.press('Enter');
      await expect(review.getByRole('button',{name:'Confirm closure'})).toBeDisabled();
      await expect(card.getByRole('alert')).toHaveText('Appointment closure dates could not be verified.',{timeout:15_000});
      await expect(summary).toBeFocused();
      await expect(card.getByLabel(/Close appointment date/)).toHaveCount(0);
      await expect(card.getByText('Date closed for new appointments.')).toHaveCount(0);
      expect(writes).toEqual([{day}]);
      release();
      const retry=card.getByRole('button',{name:'Refresh appointment closures'});
      await retry.focus();
      await page.keyboard.press('Enter');
      await expect(card.getByRole('button',{name:'Reopen '+day})).toBeVisible();
      await expect(retry).toBeFocused();
      await expect(card.getByText('Date closed for new appointments.')).toHaveCount(0);
      expect(reads).toBe(3);
      expect(writes).toEqual([{day}]);
      expect(await card.evaluate(el=>document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth)).toBe(true);
    }finally{release();await page.unrouteAll({behavior:'wait'});}
  });
}
