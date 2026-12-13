import { test, expect } from '@playwright/test';

test('customer sees active visits first and can open past appointments without changing any booking',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  const instant=days=>new Date(Date.now()+days*86400000).toISOString();
  const fixture=(id,status,days,name)=>({
    id,status,source:'self',token_number:100+Math.abs(days),version:1,
    deadline:null,risk:'none',ahead:null,actual_finish:status==='completed'?instant(days):null,
    slot:{id,tenant_id:'history-business',service_id:'history-service',business:'History demo',service:name,
      professional:'Test stylist',category:'salon',timezone:'Asia/Kolkata',allocation:'appointment',
      starts_at:instant(days),estimated_finish:instant(days+.06),upper_finish:instant(days+.09)}
  });
  const rows=[
    fixture('completed','completed',-3,'Completed sample'),
    fixture('later','confirmed',3,'Later sample'),
    fixture('overdue','confirmed',-1,'Overdue sample'),
    fixture('upcoming','confirmed',1,'Next sample'),
    fixture('cancelled','cancelled',4,'Cancelled sample'),
  ];
  let failed=true;
  let groupFeed={items:[]};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(endpoint);
    if(endpoint==='/auth/web/session')return route.fulfill({json:{session_id:'history-session',user_id:'history-user',
      expires_at:instant(1),can_use_operations:false,can_use_queue:false}});
    if(endpoint==='/schedule/bookings'){
      expect(req.headers()['x-winterfell-session']).toBe('history-session');
      return failed?route.fulfill({status:503,json:{message:'Temporarily unavailable'}}):route.fulfill({json:rows});
    }
    if(endpoint==='/schedule/booking-groups')return route.fulfill({json:groupFeed});
    if(endpoint==='/schedule/catalog')return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/book#my-bookings');
  const bookings=page.locator('#my-bookings');
  await expect(bookings.getByRole('alert')).toContainText('Could not load your appointments.');
  await expect(bookings.getByText('No appointments booked yet.')).toHaveCount(0);
  failed=false;
  await bookings.getByRole('button',{name:'Refresh',exact:true}).click();
  const attention=bookings.getByRole('region',{name:'In progress or needs attention (1)'});
  await expect(attention.getByRole('heading',{name:'Overdue sample'})).toBeVisible();
  await expect(attention.getByRole('button',{name:'Change appointment time'})).toHaveCount(0);
  const upcoming=bookings.getByRole('region',{name:'Upcoming appointments (2)'});
  await expect(upcoming.getByRole('heading',{level:3})).toHaveText(['Upcoming appointments (2)','Next sample','Later sample']);
  const old=bookings.getByRole('heading',{name:'Completed sample'});
  await expect(old).toBeHidden();
  await bookings.getByText('Past appointments (2)',{exact:true}).click();
  await expect(old).toBeVisible();
  await expect(bookings.getByRole('article').filter({has:page.getByRole("heading",{name:"Completed sample"})}).getByText(/^Finished /)).toBeVisible();
  await expect(bookings.getByRole('article').filter({hasText:'Cancelled sample'}).getByText(/Estimated finish/)).toHaveCount(0);
  const groups=bookings.getByRole('region',{name:'Private group receipts'});
  await groups.getByRole('button',{name:'View group bookings'}).click();
  await expect(groups.getByRole('alert')).toContainText('Could not load group bookings.');
  await expect(upcoming.getByRole('heading',{name:'Next sample'})).toBeVisible();
  groupFeed=[];
  await groups.getByRole('button',{name:'Retry group bookings'}).click();
  await expect(groups.getByText('No group appointments booked yet.')).toBeVisible();
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`past appointment batches stay keyboard-accessible at ${width}px`,async({page},testInfo)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  const instant=days=>new Date(Date.now()+days*86400000).toISOString();
  const count=8;
  const rows=Array.from({length:count},(_,i)=>({
    id:`past-${i+1}`,status:'cancelled',source:'self',token_number:i+1,version:1,
    deadline:null,risk:'none',ahead:null,actual_finish:null,
    slot:{id:`past-slot-${i+1}`,tenant_id:'history-business',service_id:'history-service',
      business:'Synthetic history studio',service:`Synthetic visit ${i+1}`,professional:'Sample provider',
      category:'salon',timezone:'Asia/Kolkata',allocation:'appointment',
      starts_at:instant(-count+i),estimated_finish:instant(-count+i+.02),upper_finish:instant(-count+i+.04)}
  }));
  const writes=[];
  let historyReads=0;
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'history-session',user_id:'history-user',
      expires_at:instant(1),can_use_operations:false,can_use_queue:false}});
    if(path==='/schedule/bookings'){historyReads++;return route.fulfill({json:rows});}
    if(path==='/schedule/catalog')return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/book#my-bookings');
  await page.addStyleTag({content:'html { font-size: 150% !important; }'});
  const past=page.locator('#my-bookings details').filter({hasText:'Past appointments (8)'});
  const summary=past.locator('summary');
  const more=past.getByRole('button',{name:'Show older appointments'});
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(past.getByRole('status')).toHaveText('Showing 5 of 8 past appointments, newest first.');
  const visible=past.getByRole('heading',{level:3});
  await expect(visible).toHaveText([8,7,6,5,4].map(i=>`Synthetic visit ${i}`));
  const baselineReads=historyReads;
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  if(width===390)await past.locator('.sq-form').screenshot({path:testInfo.outputPath('winterfell-web-past-appointments.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(summary).toBeFocused();
  await expect(past.getByRole('status')).toContainText('Showing 8 of 8');
  await expect(visible).toHaveText([8,7,6,5,4,3,2,1].map(i=>`Synthetic visit ${i}`));
  await page.keyboard.press('Tab');
  const fewer=past.getByRole('button',{name:'Show newest five only'});
  await expect(fewer).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(summary).toBeFocused();
  await expect(visible).toHaveCount(5);
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(visible).toHaveCount(8);
  await page.keyboard.press('Enter');
  await expect(past).not.toHaveAttribute('open','');
  await page.keyboard.press('Enter');
  await expect(visible).toHaveCount(5);
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(summary).toBeFocused();
  await expect(visible).toHaveCount(8);
  await summary.evaluate(node=>{
    // Model native close/reopen before the browser delivers the queued toggle.
    node.click();
    node.click();
  });
  await expect(past).toHaveAttribute('open','');
  await expect(summary).toBeFocused();
  await expect(visible).toHaveText([8,7,6,5,4].map(i=>`Synthetic visit ${i}`));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(historyReads).toBe(baselineReads);
  expect(writes).toEqual([]);
});
