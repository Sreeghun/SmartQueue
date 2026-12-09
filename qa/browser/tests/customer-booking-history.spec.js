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
