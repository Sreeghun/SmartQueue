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

test('synthetic staff receipt confirms status, handles failure and stops checking terminal offers',async({page},testInfo)=>{
  const now=new Date('2032-02-04T10:00:00Z');
  const deadline=new Date('2032-02-04T10:15:00Z');
  await page.clock.install({time:now});
  const tenant={id:'deadline-tenant',name:'Test studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'deadline-session',user_id:'staff',expires_at:'2032-02-04T12:00:00Z',can_use_operations:true,can_use_queue:true};
  const slot={id:'deadline-slot',tenant_id:tenant.id,service:'Cut',professional:'Test professional',
    published:true,available:true,allocation:'appointment',starts_at:'2032-02-04T11:00:00Z',timezone:'UTC'};
  const otherTenant={...tenant,id:'other-tenant',name:'Other synthetic studio'};
  let offerWrites=0;
  let statusChecks=0;
  let outcome='offered';
  let releaseStatus;
  const waitForRelease=new Promise(resolve=>{releaseStatus=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/appointment-waitlist/staff/offers/test-offer/status'){
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      statusChecks++;
      if(outcome==='failed') return route.fulfill({status:503});
      if(outcome==='delayed'){
        await waitForRelease;
        return route.fulfill({json:{status:'revoked'}});
      }
      return route.fulfill({json:{status:outcome}});
    }
    if(path==='/appointment-waitlist/staff/offers'){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.postDataJSON()).toEqual({slot_id:slot.id});
      offerWrites++;
      return route.fulfill({status:201,json:{id:'test-offer',slot_id:slot.id,service:slot.service,
        starts_at:slot.starts_at,timezone:'UTC',expires_at:deadline.toISOString(),status:'offered',version:1}});
    }
    const responses={'/auth/web/session':session,'/tenants':{items:[tenant,otherTenant]},'/services':{items:[]},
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
  await expect.poll(()=>statusChecks).toBe(1);
  await expect(panel.getByRole('button',{name:'Refresh offer status',exact:true})).toBeEnabled();
  await page.clock.fastForward(10_000);
  await expect.poll(()=>statusChecks).toBe(2);
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(30_000);
  expect(statusChecks).toBe(2);
  outcome='failed';
  await page.clock.setFixedTime(deadline);
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(()=>statusChecks).toBe(3);
  await expect(panel.getByText('Hold deadline passed.',{exact:true})).toBeVisible();
  await expect(panel.getByText(/current offer status is unconfirmed/i)).toBeVisible();
  await expect(panel.getByText('Offer status: expired.',{exact:true})).toHaveCount(0);
  outcome='accepted';
  await panel.getByRole('button',{name:'Refresh offer status',exact:true}).click();
  await expect(panel.getByText('Offer status: accepted.',{exact:true})).toBeVisible();
  if(process.env.SMARTQUEUE_OFFER_RECEIPT_SCREENSHOT){
    await panel.screenshot({path:testInfo.outputPath('waitlist-offer-accepted.png'),animations:'disabled'});
  }
  await page.clock.fastForward(30_000);
  expect(statusChecks).toBe(4);

  outcome='delayed';
  await panel.getByRole('button',{name:'Refresh offer status',exact:true}).click();
  await expect.poll(()=>statusChecks).toBe(5);
  await page.getByLabel('Active business').selectOption(otherTenant.id);
  await expect(panel.getByText('Offer status: accepted.',{exact:true})).toHaveCount(0);
  releaseStatus();
  await expect(panel.getByText('Offer status: revoked.',{exact:true})).toHaveCount(0);
  await page.clock.fastForward(30_000);
  expect(statusChecks).toBe(5);
  expect(offerWrites).toBe(1);
});

test('a closed receipt guides staff to a fresh preview without issuing a new offer',async({page},testInfo)=>{
  const tenant={id:'reoffer-tenant',name:'Sample studio',role:'receptionist',timezone:'UTC',status:'active'};
  const now=Date.now();
  const session={session_id:'reoffer-session',user_id:'staff',expires_at:new Date(now+3600000).toISOString(),can_use_operations:true};
  const slot={id:'reoffer-slot',tenant_id:tenant.id,service:'Cut',professional:'Sample staff',published:true,
    available:true,allocation:'appointment',starts_at:new Date(now+86400000).toISOString(),timezone:'UTC'};
  let available=true, checked=0;
  const keys=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/appointment-waitlist/staff/offers'){
      expect(req.method()).toBe('POST');
      expect(req.postDataJSON()).toEqual({slot_id:slot.id});
      keys.push(req.headers()['idempotency-key']);
      available=false;
      return route.fulfill({status:201,json:{id:'offer-'+keys.length,slot_id:slot.id,service:slot.service,
        status:'offered',version:1,starts_at:slot.starts_at,timezone:'UTC',expires_at:new Date(now+900000).toISOString()}});
    }
    if(/^\/appointment-waitlist\/staff\/offers\/offer-\d+\/status$/.test(path)){
      expect(req.method()).toBe('GET');
      return route.fulfill({json:{status:keys.length===1?'declined':'offered'}});
    }
    if(path==='/appointment-waitlist/staff/offers/preview'){
      expect(req.method()).toBe('GET');
      expect(url.searchParams.get('slot_id')).toBe(slot.id);
      checked++;
      return route.fulfill({json:{status:'eligible',expired_offers:0,other_closed_offers:1,history_capped:false}});
    }
    const responses={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[]},
      '/schedule/professionals':[],'/schedule/slots':[],'/schedule/reception-bookings':[],'/schedule/catalog':available?[slot]:[]};
    return route.fulfill(path in responses?{json:responses[path]}:{status:404});
  });
  await page.goto('/operations?tab=waitlist');
  const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
  await panel.getByLabel(/Offer appointment date/).fill(slot.starts_at.slice(0,10));
  await panel.getByRole('button',{name:'Load available slots'}).click();
  const slotPicker=panel.getByLabel('Appointment slot');
  await slotPicker.selectOption(slot.id);
  const issue=panel.getByRole('button',{name:'Create temporary offer'});
  await issue.click();
  await expect(panel.getByText('Offer status: declined.',{exact:true})).toBeVisible();
  const review=panel.getByRole('button',{name:'Review same slot for next offer'});
  await review.click();
  await expect(panel.getByRole('alert')).toContainText('No new offer was sent.');
  expect(keys).toHaveLength(1);
  available=true;
  await review.click();
  await expect(slotPicker).toHaveValue(slot.id);
  await expect(issue).toBeDisabled();
  expect(keys).toHaveLength(1);
  if(process.env.SMARTQUEUE_OFFER_RECEIPT_SCREENSHOT){
    await panel.screenshot({path:testInfo.outputPath('waitlist-review-next-offer.png'),animations:'disabled'});
  }
  await panel.getByRole('button',{name:'Preview next eligible offer'}).click();
  await expect(issue).toBeEnabled();
  expect(checked).toBe(1);
  expect(keys).toHaveLength(1);
  await issue.click();
  await expect.poll(()=>keys.length).toBe(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);
});

test('manager reoffer opt-in requires preview and survives same-key retry; receptionist cannot opt in',async({page},testInfo)=>{
  const now=Date.now();
  const tenant={id:'opt-in-tenant',name:'Synthetic studio',role:'manager',timezone:'UTC',status:'active'};
  const reception={...tenant,id:'reception-tenant',name:'Reception studio',role:'receptionist'};
  const session={session_id:'opt-in-session',user_id:'staff',expires_at:new Date(now+3600000).toISOString(),can_use_operations:true};
  const slot={id:'opt-in-slot',tenant_id:tenant.id,service:'Cut',professional:'Synthetic professional',published:true,
    available:true,allocation:'appointment',starts_at:new Date(now+86400000).toISOString(),timezone:'UTC'};
  const writes=[];
  let staffStatus={status:"offered"};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/appointment-waitlist/staff/offers/preview') return route.fulfill({json:{status:'eligible',expired_offers:0,other_closed_offers:0,history_capped:false}});
    if(path==='/appointment-waitlist/staff/offers'){
      writes.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});
      if(writes.length===1)return route.fulfill({status:503});
      return route.fulfill({status:201,json:{id:'opt-in-offer',slot_id:slot.id,service:slot.service,status:'offered',version:1,
        starts_at:slot.starts_at,timezone:'UTC',expires_at:new Date(now+900000).toISOString()}});
    }
    if(path==='/appointment-waitlist/staff/offers/opt-in-offer/status')return route.fulfill({json:staffStatus});
    const responses={'/auth/web/session':session,'/tenants':{items:[tenant,reception]},'/services':{items:[]},
      '/schedule/professionals':[],'/schedule/slots':[],'/schedule/reception-bookings':[],
      '/schedule/catalog':[{...slot,tenant_id:new URL(req.url()).searchParams.get('tenant_id')}]};
    return route.fulfill(path in responses?{json:responses[path]}:{status:404});
  });
  await page.goto('/operations?tab=waitlist');
  const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
  const load=async()=>{
    await panel.getByLabel(/Offer appointment date/).fill(slot.starts_at.slice(0,10));
    await panel.getByRole('button',{name:'Load available slots'}).click();
    await panel.getByLabel('Appointment slot').selectOption(slot.id);
  };
  await load();
  const opt=panel.getByRole('checkbox',{name:'Allow one automatic replacement offer'});
  await expect(opt).toHaveCount(0);
  await panel.getByRole('button',{name:'Preview next eligible offer'}).click();
  await expect(opt).not.toBeChecked();
  await opt.check();
  expect(writes).toHaveLength(0);
  await panel.getByRole('button',{name:'Create temporary offer'}).click();
  await expect(panel.getByText(/retry preserves your original/)).toBeVisible();
  await panel.getByRole('button',{name:'Retry same offer'}).click();
  await expect(panel.getByText(/One replacement offer authorized/)).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[0].body).toEqual({slot_id:slot.id,auto_reoffer:true});
  expect(writes[1]).toEqual(writes[0]);
  const refresh=panel.getByRole('button',{name:'Refresh offer status'});
  const review=panel.getByRole('button',{name:'Review same slot for next offer'});
  staffStatus={status:'declined',replacement_status:null};
  await refresh.click();
  await expect(panel.getByText('Offer status: declined.')).toBeVisible();
  await expect(panel.getByText(/No automatic replacement has been confirmed/)).toBeVisible();
  await expect(review).toBeEnabled();
  staffStatus={status:'declined',replacement_status:'offered'};
  await refresh.click();
  await expect(panel.getByText('Automatic replacement status: offered.')).toBeVisible();
  await expect(review).toHaveCount(0);
  await panel.screenshot({path:testInfo.outputPath('staff-replacement-status.png'),animations:'disabled'});
  staffStatus={status:'declined',replacement_status:'accepted'};
  await refresh.click();
  await expect(panel.getByText('Automatic replacement status: accepted.')).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(writes).toHaveLength(2);
  await page.getByLabel('Active business').selectOption(reception.id);
  await load();
  await panel.getByRole('button',{name:'Preview next eligible offer'}).click();
  await expect(panel.getByText(/An eligible applicant/)).toBeVisible();
  await expect(opt).toHaveCount(0);
  expect(writes).toHaveLength(2);
});
