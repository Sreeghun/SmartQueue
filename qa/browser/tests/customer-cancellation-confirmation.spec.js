import {expect,test} from '@playwright/test';

test('customer reviews one visit, can back out, and confirms only after a fresh snapshot',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const now=Date.now();
  const booking={id:'sample-booking',status:'confirmed',source:'self',token_number:7,version:1,
    deadline:null,risk:'none',ahead:null,dependent:{id:'sample-attendee',name:'Sample Guest'},
    slot:{id:'sample-slot',tenant_id:'sample-tenant',service_id:'sample-service',business:'Sample Studio',
      service:'Sample Consultation',professional:'Sample Staff',timezone:'Asia/Kolkata',allocation:'appointment',
      starts_at:new Date(now+86400000).toISOString(),estimated_finish:new Date(now+88200000).toISOString(),
      upper_finish:new Date(now+88800000).toISOString()}};
  let current=booking;
  const writes=[];
  let releaseFirst;
  const holdFirst=new Promise(resolve=>{releaseFirst=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:{session_id:'cancel-session',user_id:'sample-user',
      expires_at:new Date(now+3600000).toISOString(),can_use_operations:false,can_use_queue:false}});
    if(path==='/api/v1/schedule/bookings')return route.fulfill({json:[current]});
    if(path==='/api/v1/schedule/bookings/sample-booking'){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-winterfell-session']).toBe('cancel-session');
      writes.push(req.postDataJSON());
      if(writes.length===1){await holdFirst;return route.fulfill({status:503,json:{message:'Unavailable'}});}
      current={...booking,status:'cancelled',version:2};
      return route.fulfill({json:current});
    }
    if(path==='/api/v1/schedule/catalog'||path==='/api/v1/schedule/booking-groups'||path==='/api/v1/schedule/reschedule-proposals')
      return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/book#my-bookings');
  const bookings=page.locator('#my-bookings');
  const card=bookings.getByRole('article').filter({hasText:'Sample Consultation'});
  const cancel=card.getByRole('button',{name:'Cancel booking',exact:true});
  const review=card.getByRole('region',{name:'Review cancellation'});
  const confirm=review.getByRole('button',{name:'Confirm cancellation'});
  const keep=review.getByRole('button',{name:'Keep appointment'});
  await cancel.click();
  await expect(keep).toBeFocused();
  await expect(review.getByText(/Sample Consultation · WF-0007/)).toBeVisible();
  await expect(review.getByText('Booked for Sample Guest',{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
  await keep.click();
  await expect(review).toHaveCount(0);
  await expect(cancel).toBeFocused();
  expect(writes).toEqual([]);
  await cancel.click();
  await confirm.focus();
  try{
    await confirm.press('Enter');
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveAttribute('aria-busy','true');
    await confirm.press('Enter');
    await expect.poll(()=>writes.length).toBe(1);
  }finally{releaseFirst();}
  await expect(confirm).toBeDisabled();
  await expect(confirm).toBeFocused();
  await expect(review.getByRole('alert')).toContainText('Refresh the appointment');
  await confirm.press('Enter');
  expect(writes).toHaveLength(1);
  await bookings.getByRole('button',{name:'Refresh',exact:true}).click();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('status').filter({hasText:'Appointment WF-0007 cancelled.'})).toBeVisible();
  await bookings.getByText('Past appointments (1)',{exact:true}).click();
  await expect(card.getByText('Cancelled',{exact:true})).toBeVisible();
  expect(writes).toEqual([{action:'cancel',expected_version:1},{action:'cancel',expected_version:1}]);
});
