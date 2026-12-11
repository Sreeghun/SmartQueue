import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,200],[390,175]])test(`waitlist changes require a fresh read after an uncertain result at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const option={business:'Synthetic Studio',service:'Consultation',service_id:'service',timezone:'Asia/Kolkata'};
  const entry={...option,id:'entry',day,status:'waiting',version:1};
  const writes=[];
  let reads=0,saved;
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.slice(7);
    if(req.method()!=='GET'){
      writes.push([req.method(),path,req.postDataJSON()]);
      if(req.method()==='POST')saved=entry;
      if(req.method()==='PATCH')saved={...entry,status:'cancelled',version:2};
      return route.fulfill({status:503,json:{message:'Synthetic lost receipt'}});
    }
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'fixture-session',user_id:'customer',expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:false,can_use_queue:false}});
    if(path==='/appointment-waitlist/options')return route.fulfill({json:{items:[option]}});
    if(path==='/appointment-waitlist'){
      expect(req.headers()['x-winterfell-session']).toBe('fixture-session');
      return route.fulfill(++reads===2?{status:503,json:{message:'Synthetic read failure'}}:{json:{items:saved?[saved]:[]}});
    }
    return route.fulfill({json:path==='/appointment-waitlist/offers'?{items:[]}:[]});
  });
  await page.goto('/book');
  await page.addStyleTag({content:`html{font-size:${zoom}%}`});
  const section=page.getByRole('region',{name:'Appointment waitlist',exact:true});
  const heading=section.getByRole('heading',{name:'Appointment waitlist',exact:true});
  const check=section.getByRole('button',{name:'Check waitlist entries'});
  await section.getByLabel('Waitlist service').selectOption('service');
  await section.getByLabel('Preferred date').fill(day);
  await section.getByRole('button',{name:'Join waitlist'}).press('Enter');
  await expect(section.getByRole('alert')).toContainText('change wasn’t confirmed');
  await expect(heading).toBeFocused();
  await expect(section.getByRole('button',{name:'Join waitlist'})).toHaveCount(0);
  expect(reads).toBe(1);
  if(width===390) await section.screenshot({path:info.outputPath('waitlist-check-before-retry.png'),animations:'disabled'});
  expect(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(check).toBeFocused();
  await check.press('Enter');
  await expect(section.getByRole('alert')).toContainText('Synthetic read failure');
  await expect(section.getByRole('button',{name:'Join waitlist'})).toHaveCount(0);
  await check.press('Enter');
  await expect(section.getByText('You already joined for this service and date.')).toBeVisible();
  await expect(section.getByLabel('Preferred date')).toHaveValue(day);
  await expect(section.getByRole('button',{name:'Join waitlist'})).toBeDisabled();
  await section.getByRole('button',{name:/Cancel waitlist entry for/}).press('Enter');
  await section.getByRole('button',{name:'Confirm leaving waitlist'}).press('Enter');
  await expect(check).toBeVisible();
  await expect(section.getByRole('button',{name:'Confirm leaving waitlist'})).toHaveCount(0);
  expect(reads).toBe(3);
  await check.press('Enter');
  await expect(section.getByText(/· Cancelled$/)).toBeVisible();
  expect(reads).toBe(4);
  expect(writes).toEqual([
    ['POST','/appointment-waitlist',{service_id:'service',day}],
    ['PATCH','/appointment-waitlist/entry/cancel',{expected_version:1}],
  ]);
});
