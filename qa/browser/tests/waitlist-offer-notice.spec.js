import {expect,test} from '@playwright/test';

test('an offer arriving after page load appears without a booking and clears at expiry',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  const session={session_id:'offer-notice-synthetic',user_id:'customer',
    expires_at:new Date(now+3600000).toISOString(),can_use_operations:false,can_use_queue:false};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',business:'Sample Studio',service:'Consultation',
    starts_at:new Date(now+3600000).toISOString(),expires_at:new Date(now+35000).toISOString(),
    timezone:'Asia/Kolkata',status:'offered',version:1};
  let requests=0;
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/appointment-waitlist/offers'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      return route.fulfill({json:{items:++requests>=2?[offer]:[]}});
    }
    if(path==='/schedule/catalog'||path==='/schedule/bookings'||path==='/schedule/reschedule-proposals')
      return route.fulfill({json:[]});
    if(path==='/appointment-waitlist')return route.fulfill({json:{items:[]}});
    return route.fulfill({status:404,json:{message:'Outside fixture'}});
  });
  await page.goto('/book');
  await expect.poll(()=>requests).toBe(1);
  await expect(page.getByText('You have an appointment offer.')).toHaveCount(0);
  await page.clock.fastForward(21000);
  await expect(page.getByText(/You have an appointment offer/)).toBeVisible();
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(page.getByRole('button',{name:'Review offer',exact:true})).toBeVisible();
  expect(writes).toEqual([]);
  await page.clock.fastForward(16000);
  await expect(page.getByText(/You have an appointment offer/)).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Review offer',exact:true})).toHaveCount(0);
  await expect(page.getByText('Expired',{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
});
