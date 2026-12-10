import {expect,test} from '@playwright/test';

test('mobile customer explicitly opens and hides an advance check-in QR',async({page},info)=>{
  await page.emulateMedia({colorScheme:'dark'});
  const now=Date.now();
  const visit=new Date(now+2*86400000);
  visit.setUTCHours(8,0,0,0);
  const date=visit.toISOString().slice(0,10);
  const validFrom=Date.parse(date+'T00:00:00+05:30');
  const booking={id:'advance-booking',token_number:11,source:'self',status:'confirmed',version:1,deadline:null,
    risk:'none',ahead:null,slot:{id:'advance-slot',tenant_id:'example-tenant',allocation:'appointment',
      starts_at:visit.toISOString(),ends_at:new Date(+visit+1800000).toISOString(),
      estimated_finish:new Date(+visit+1800000).toISOString(),upper_finish:new Date(+visit+1800000).toISOString(),
      service:'Future consultation',business:'Sample Clinic',professional:'Sample doctor',timezone:'Asia/Kolkata'}};
  const session={access_token:'sample-mobile-advance-token',user_id:'test-customer',expires_at:new Date(now+3600000).toISOString()};
  const writes=[];
  let groupFeed={items:[]};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path==='/api/v1/auth/login')return route.fulfill({json:{challenge_id:'sample-challenge'}});
    if(path==='/api/v1/auth/verify-otp')return route.fulfill({json:session});
    if(path==='/api/v1/schedule/booking-groups')return route.fulfill({json:groupFeed});
    if(path==='/api/v1/schedule/bookings')return route.fulfill({json:[booking]});
    if(path==='/api/v1/schedule/bookings/advance-booking/check-in-code'){
      writes.push(req.method());
      expect(req.headers().authorization).toBe('Bearer '+session.access_token);
      expect(url.search).toBe('?appointment_day=true');
      return route.fulfill({json:{code:'Appointment '+'A'.repeat(43),
        valid_from:new Date(validFrom).toISOString(),expires_at:new Date(validFrom+86400000).toISOString()}});
    }
    if(path==='/api/v1/schedule/catalog'||path==='/api/v1/account/favorites'||path==='/api/v1/schedule/reschedule-proposals')
      return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Profile'}).click();
  await page.getByRole('textbox',{name:'Email',exact:true}).fill('test@example.com');
  await page.getByRole('button',{name:'Request code',exact:true}).click();
  await page.getByRole('textbox',{name:'Six-digit verification code',exact:true}).fill('123456');
  await page.getByRole('button',{name:'Verify',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'My Token'}).click();
  await expect(page.getByText('Could not refresh private group receipts.',{exact:true})).toBeVisible();
  groupFeed=[];
  await page.getByRole('button',{name:'Retry group receipts'}).click();
  await expect(page.getByText('Could not refresh private group receipts.',{exact:true})).toHaveCount(0);
  const advance=page.getByRole('button',{name:'Get QR for appointment day',exact:true});
  await expect(advance).toBeVisible();
  expect(writes).toEqual([]);
  await page.screenshot({path:info.outputPath('winterfell-app-sample-appointment.png'),animations:'disabled'});
  await advance.click();
  await expect(page.getByLabel('Appointment check-in QR code')).toBeVisible();
  await expect(page.getByText(/Show this one-time code at reception on your appointment day/)).toBeVisible();
  await page.getByRole('button',{name:'Hide check-in QR',exact:true}).click();
  await expect(page.getByLabel('Appointment check-in QR code')).toHaveCount(0);
  expect(writes).toEqual(['POST']);
});
