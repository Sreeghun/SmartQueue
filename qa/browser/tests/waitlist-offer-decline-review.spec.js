import {expect,test} from '@playwright/test';

for (const width of [320,390]) test(`decline requires explicit review and restores keyboard focus at ${width}`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  const now=Date.now();
  const session={session_id:'offer-review-synthetic',user_id:'customer',
    expires_at:new Date(now+3600000).toISOString(),can_use_operations:false,can_use_queue:false};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',business:'Synthetic Studio',service:'Consultation',
    starts_at:new Date(now+3600000).toISOString(),expires_at:new Date(now+350000).toISOString(),
    timezone:'Asia/Kolkata',status:'offered',version:1};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([path,req.method(),req.postDataJSON()]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/appointment-waitlist/offers')return route.fulfill({json:{items:[offer]}});
    if(path==='/appointment-waitlist/offers/sample-offer/decline'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      offer.status='declined';offer.version++;
      return route.fulfill({json:offer});
    }
    if(path==='/schedule/catalog'||path==='/schedule/bookings'||path==='/schedule/reschedule-proposals')
      return route.fulfill({json:[]});
    if(path==='/appointment-waitlist')return route.fulfill({json:{items:[]}});
    return route.fulfill({status:404,json:{message:'Outside fixture'}});
  });
  await page.goto('/book');
  await page.addStyleTag({content:'html{font-size:150%}'});
  await page.getByRole('button',{name:'See appointment offers'}).click();
  const card=page.getByRole('article').filter({hasText:'Synthetic Studio'});
  const decline=card.getByRole('button',{name:'Decline offer',exact:true});
  await decline.press('Enter');
  const keep=card.getByRole('button',{name:'Keep offer'});
  await expect(keep).toBeFocused();
  expect(writes).toEqual([]);
  await keep.press('Escape');
  await expect(decline).toBeFocused();
  await decline.press('Enter');
  await keep.press('Enter');
  await expect(decline).toBeFocused();
  await decline.press('Enter');
  await expect(keep).toBeFocused();
  expect(writes).toEqual([]);
  expect(await card.evaluate(node=>node.scrollWidth <= node.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if(width===390)await card.screenshot({path:testInfo.outputPath('winterfell-web-keep-offer.png'),animations:'disabled'});
  await page.keyboard.press('Tab');
  const confirm=card.getByRole('button',{name:'Confirm decline'});
  await expect(confirm).toBeFocused();
  await confirm.press('Enter');
  await expect(page.getByText('Offer declined. No appointment was booked.')).toBeVisible();
  expect(writes).toEqual([['/appointment-waitlist/offers/sample-offer/decline','PATCH',{expected_version:1}]]);
});
