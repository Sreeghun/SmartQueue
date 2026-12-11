import {expect,test} from '@playwright/test';

for(const width of [320,390,1280])test('counter assignment removal requires reviewed scope at '+width+'px',async({page},info)=>{
  const staff='aea220b0-6645-4b6c-81aa-19601327fd2a';
  const counter='3e21dd28-1674-48b0-afdf-9dce983226dd';
  const desk='Sample front desk with a long name';
  const writes=[];
  let pauseWrite=false, release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname.slice('/api/v1'.length);
    if(req.method()!=='GET'){
      writes.push([req.method(),path,req.postDataJSON(),req.headers()['x-tenant-id']]);
      if(pauseWrite)await held;
      return route.fulfill({json:{assigned:false}}).catch(()=>{});
    }
    const payload={
      '/auth/web/session':{session_id:'session-a',user_id:'owner-a',expires_at:'2099-01-01T00:00:00Z',can_use_queue:true,can_use_operations:true},
      '/tenants':{items:[{id:'tenant-a',name:'Sample studio',role:'owner',status:'active',timezone:'Asia/Kolkata'}]},
      '/services':{items:[]},
      '/queue/counter-staff':[{user_id:staff,role:'counter_staff'}],
      '/queue/counters':[{id:counter,name:desk,service_id:'service-a',assigned_user_ids:writes.length?[]:[staff]}],
    }[path];
    return route.fulfill({json:payload??[]});
  });
  await page.goto('/operations?tab=service-counters');
  await page.addStyleTag({content:'html {font-size:150%!important}'});
  const trigger=page.getByRole('button',{name:'Remove aea220b0 from '+desk});
  const review=page.getByRole('group',{name:'Review counter assignment removal'});
  await trigger.press('Enter');
  await expect(review).toContainText('Remove counter staff / aea220b0 from '+desk+'? Their business role stays the same.');
  const keep=review.getByRole('button',{name:'Keep assignment'});
  const confirm=review.getByRole('button',{name:'Confirm removal'});
  await expect(keep).toBeFocused();
  expect(writes).toEqual([]);
  expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await review.screenshot({path:info.outputPath('synthetic-counter-removal-review.png'),animations:'disabled'});
  await keep.press('Escape');
  await expect(review).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(writes).toEqual([]);
  if(width===390){
    await trigger.press('Enter');
    const existingFocus=page.getByLabel('Active business');
    await existingFocus.focus();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
    await expect(review).toHaveCount(0);
    await expect(existingFocus).toBeFocused();
    expect(writes).toEqual([]);
  }
  await trigger.press('Enter');
  await expect(keep).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  pauseWrite=width===320;
  await confirm.press('Enter');
  if(pauseWrite){
    try{
      await expect.poll(()=>writes.length).toBe(1);
      const existingFocus=page.getByLabel('Active business');
      await existingFocus.focus();
      await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
      await expect(review).toHaveCount(0);
      await expect(existingFocus).toBeFocused();
      release();
      await expect(page.getByRole('alert').filter({hasText:'Removal could not be confirmed.'})).toBeVisible();
      await expect(page.getByText('Assignment removed.',{exact:true})).toHaveCount(0);
      await expect(trigger).toHaveCount(0);
      await page.getByRole('button',{name:'Refresh counters'}).press('Enter');
      await expect(page.getByText('No assigned staff.',{exact:true})).toBeVisible();
      expect(writes).toEqual([['PUT','/queue/counters/'+counter+'/assignments/'+staff,{assigned:false},'tenant-a']]);
      return;
    }finally{release();await page.unrouteAll({behavior:'wait'});}
  }
  await expect(page.getByText('Assignment removed.',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Service counters',exact:true})).toBeFocused();
  await expect(trigger).toHaveCount(0);
  expect(writes).toEqual([['PUT','/queue/counters/'+counter+'/assignments/'+staff,{assigned:false},'tenant-a']]);
});
