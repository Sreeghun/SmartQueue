import {expect,test} from '@playwright/test';

test('staff previews eligibility without a hold and issuance rechecks stale availability',async({page})=>{
  const tenant={id:'preview-tenant',name:'Synthetic studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'preview-session',user_id:'staff',expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const slot={id:'preview-slot',tenant_id:tenant.id,service:'Cut',professional:'Test professional',published:true,available:true,allocation:'appointment',starts_at:new Date(Date.now()+86400000).toISOString(),timezone:'UTC'};
  let status='empty';let posts=0;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();const url=new URL(req.url());const path=url.pathname.replace('/api/v1','');
    if(path==='/appointment-waitlist/staff/offers/preview'){
      expect(req.method()).toBe('GET');expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(url.searchParams.get('slot_id')).toBe(slot.id);
      return route.fulfill({json:{status,expired_offers:1,other_closed_offers:0,history_capped:false}});
    }
    if(path==='/appointment-waitlist/staff/offers'){
      posts++;expect(req.method()).toBe('POST');expect(req.postDataJSON()).toEqual({slot_id:slot.id});
      return route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'Unavailable'}});
    }
    const data={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[]},'/schedule/professionals':[], '/schedule/slots':[], '/schedule/reception-bookings':[], '/schedule/catalog':[slot], '/appointment-waitlist/staff':{items:[]}}[path];
    return route.fulfill(data?{json:data}:{status:404});
  });
  await page.goto('/operations?tab=waitlist');
  const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
  await panel.getByLabel(/Offer appointment date/).fill(slot.starts_at.slice(0,10));
  await panel.getByRole('button',{name:'Load available slots'}).click();
  await panel.getByLabel('Appointment slot').selectOption(slot.id);
  const preview=panel.getByRole('button',{name:'Preview next eligible offer'});
  const issue=panel.getByRole('button',{name:'Create temporary offer'});
  await preview.click();await expect(panel.getByRole('status')).toContainText('No eligible applicant');await expect(issue).toBeDisabled();
  status='unavailable';await preview.click();await expect(panel.getByRole('status')).toContainText('no longer available');
  status='eligible';await preview.click();await expect(panel.getByRole('status')).toContainText('1 expired');
  expect(posts).toBe(0);await issue.click();await expect(panel.getByRole('alert')).toContainText('no longer available');expect(posts).toBe(1);
});

test('an issued waitlist receipt stops showing an active hold at its deadline',async({page},testInfo)=>{
  const now=new Date('2032-02-04T10:00:00Z');
  const deadline=new Date('2032-02-04T10:15:00Z');
  await page.clock.install({time:now});
  const tenant={id:'deadline-tenant',name:'Test studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'deadline-session',user_id:'staff',expires_at:'2032-02-04T12:00:00Z',can_use_operations:true,can_use_queue:true};
  const slot={id:'deadline-slot',tenant_id:tenant.id,service:'Cut',professional:'Test professional',
    published:true,available:true,allocation:'appointment',starts_at:'2032-02-04T11:00:00Z',timezone:'UTC'};
  let offerWrites=0;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/appointment-waitlist/staff/offers'){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.postDataJSON()).toEqual({slot_id:slot.id});
      offerWrites++;
      return route.fulfill({status:201,json:{id:'test-offer',slot_id:slot.id,service:slot.service,
        starts_at:slot.starts_at,timezone:'UTC',expires_at:deadline.toISOString(),status:'offered',version:1}});
    }
    const responses={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[]},
      '/schedule/professionals':[],'/schedule/slots':[],'/schedule/reception-bookings':[],
      '/schedule/catalog':offerWrites?[]:[slot]};
    return route.fulfill(path in responses?{json:responses[path]}:{status:404});
  });
  await page.goto('/operations?tab=waitlist');
  const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
  await panel.getByRole('button',{name:'Load available slots'}).click();
  await panel.getByLabel('Appointment slot').selectOption(slot.id);
  await panel.getByRole('button',{name:'Create temporary offer'}).click();
  await expect(panel.getByText('Offer status: offered.',{exact:true})).toBeVisible();
  await page.clock.setFixedTime(new Date(deadline.getTime()-1000));
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel.getByText('Offer status: offered.',{exact:true})).toBeVisible();
  await page.clock.setFixedTime(deadline);
  await page.clock.runFor(1000);
  await expect(panel.getByText('Hold deadline passed.',{exact:true})).toBeVisible();
  await expect(panel.getByText('Offer status: offered.',{exact:true})).toHaveCount(0);
  await expect(panel.getByText(/customer may already have accepted/)).toBeVisible();
  expect(offerWrites).toBe(1);
  if(process.env.SMARTQUEUE_OFFER_RECEIPT_SCREENSHOT){
    await panel.screenshot({path:testInfo.outputPath('waitlist-hold-deadline.png'),animations:'disabled'});
  }
});
