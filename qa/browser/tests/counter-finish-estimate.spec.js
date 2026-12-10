import {expect,test} from '@playwright/test';

test('counter staff updates a serving estimate without moving a reservation',async({page},info)=>{
  const now=Date.now();
  const tenant={id:'sample',name:'Maple Studio',role:'counter_staff',status:'active',timezone:'Asia/Kolkata'};
  const session={user_id:'staff',session_id:'browser-station',expires_at:new Date(now+1800000).toISOString(),
    can_use_operations:false,can_use_queue:true};
  const station={id:'desk',name:'Counter A',service:'Consultation',session_id:'lane',session_status:'open',
    waiting:1,next_token:{id:'next',number:2,version:1},
    active:{id:'assigned',number:1,version:3,status:'serving',starts_at:new Date(now-300000).toISOString(),
      expected_end:'2027-01-01T11:30:00Z'}};
  const saves=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith('/auth/web/session'))return route.fulfill({json:session});
    if(path.endsWith('/tenants'))return route.fulfill({json:{items:[tenant]}});
    if(path.endsWith('/queue/my-counters'))return route.fulfill({json:[station]});
    if(path.endsWith('/schedule/reception-bookings/assigned')){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      saves.push(req.postDataJSON());
      if(saves.length===1)return route.fulfill({status:409,json:{code:'PROTECTED_APPOINTMENT',message:'Walk-in would overlap protected appointment time.'}});
      station.active={...station.active,version:4,expected_end:'2027-01-01T11:40:00Z'};
      return route.fulfill({json:{status:'serving',version:4}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/queue');
  const desk=page.getByRole('region',{name:'Counter A'});
  const remaining=desk.getByLabel('Minutes still needed');
  await expect(desk.getByText(/Current estimated finish.*5:00 pm/)).toBeVisible();
  await remaining.fill('45');
  await desk.getByRole('button',{name:'Update finish estimate'}).click();
  await expect(page.getByRole('alert').filter({hasText:'protected appointment'})).toBeVisible();
  await remaining.fill('12');
  await desk.getByRole('button',{name:'Update finish estimate'}).click();
  await expect(page.getByRole('status').filter({hasText:'finish estimate updated'})).toBeVisible();
  await expect(desk.getByText(/Current estimated finish.*5:10 pm/)).toBeVisible();
  await page.screenshot({path:info.outputPath('winterfell-counter-finish-estimate.png'),animations:'disabled'});
  expect(saves).toEqual([
    {action:'extend',expected_version:3,remaining_min:45},
    {action:'extend',expected_version:3,remaining_min:12},
  ]);
});
