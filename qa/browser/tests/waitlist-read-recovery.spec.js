import {expect,test} from '@playwright/test';

test.use({viewport:{width:320,height:760},reducedMotion:'reduce'});

test('malformed waitlist reads stay unavailable, recover in place, and never book or accept',async({page},info)=>{
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  const session={session_id:'waitlist-recovery-fixture',user_id:'customer',
    expires_at:new Date(now+3600000).toISOString(),can_use_operations:false,can_use_queue:false};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',business:'Sample Studio',service:'Consultation',
    starts_at:new Date(now+3600000).toISOString(),expires_at:new Date(now+600000).toISOString(),
    timezone:'Asia/Kolkata',status:'offered',version:1};
  let offers=0, options=0, entries=0;
  const writes=[], pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([req.method(),path]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/appointment-waitlist/offers'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      const response=[[],{items:[{...offer,timezone:'Invalid/Example'}]},
        {items:[offer]},{items:null},{items:[]}][offers++]??{items:[]};
      return route.fulfill({json:response});
    }
    if(path==='/appointment-waitlist/options'){
      expect(req.headers()['x-winterfell-session']).toBeUndefined();
      return route.fulfill({json:++options===1?[]:{items:[]}});
    }
    if(path==='/appointment-waitlist'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      return route.fulfill({json:++entries===2?{items:[null]}:{items:[]}});
    }
    if(['/schedule/catalog','/schedule/bookings','/schedule/reschedule-proposals'].includes(path))return route.fulfill({json:[]});
    return route.fulfill({status:404,json:{message:'Outside fixture'}});
  });

  await page.goto('/book');
  await expect.poll(()=>offers).toBe(1);
  const offerPanel=page.getByRole('region',{name:'Waitlist offers'});
  await offerPanel.getByText('Appointment offers',{exact:true}).click();
  await expect(offerPanel.getByRole('alert')).toContainText('Could not check appointment offers.');
  await expect(offerPanel.getByText('No appointment offers yet.')).toHaveCount(0);
  expect(await offerPanel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await offerPanel.screenshot({path:info.outputPath('waitlist-offers-recovery-320.png'),animations:'disabled'});
  await expect.poll(()=>offers).toBe(2);
  await offerPanel.getByRole('button',{name:'Refresh offers'}).click();
  await offerPanel.getByRole('button',{name:'Review offer',exact:true}).click();
  await expect(offerPanel.getByRole('button',{name:'Confirm and book'})).toBeVisible();
  await page.clock.fastForward(21000);
  await expect(offerPanel.getByRole('alert')).toContainText('Could not check appointment offers.');
  await expect(offerPanel.getByRole('button',{name:'Confirm and book'})).toHaveCount(0);
  await expect(offerPanel.getByText('You have an appointment offer.')).toHaveCount(0);
  await offerPanel.getByRole('button',{name:'Refresh offers'}).click();
  await expect(offerPanel.getByText('No appointment offers yet.')).toBeVisible();
  await expect(offerPanel.getByRole('alert')).toHaveCount(0);

  const waitlist=page.getByRole('region',{name:'Appointment waitlist',exact:true});
  await expect(waitlist.getByRole('alert')).toContainText('Could not read the appointment waitlist.');
  await expect(waitlist.getByText('You do not have any appointment waitlist entries.')).toHaveCount(0);
  await waitlist.getByRole('button',{name:'Reload waitlist'}).click();
  await expect.poll(()=>entries).toBe(2);
  await expect(waitlist.getByRole('alert')).toContainText('Could not read the appointment waitlist.');
  await expect(waitlist.getByRole('button',{name:'Join waitlist'})).toHaveCount(0);
  await waitlist.getByRole('button',{name:'Reload waitlist'}).click();
  await expect(waitlist.getByText('You do not have any appointment waitlist entries.')).toBeVisible();
  expect(writes).toEqual([]);
  expect(pageErrors).toEqual([]);
});
