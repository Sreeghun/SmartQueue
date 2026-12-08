import {expect,test} from '@playwright/test';

for(const scenario of ['retry','conflict']){
test('reception reviews a replacement without editing the current reservation: '+scenario,async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'proposal-tenant',name:'Proposal Studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'staff-proposal-session',user_id:'staff-user',
    expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const alternateDay=new Date(Date.now()+172800000).toISOString().slice(0,10);
  const original={id:'current-slot',tenant_id:tenant.id,business:tenant.name,category:'salon',timezone:'UTC',
    service_id:'cut',service:'Cut',professional:'Original Stylist',starts_at:day+'T10:00:00Z',
    estimated_finish:day+'T10:30:00Z',allocation:'appointment',published:true,available:false};
  const next={...original,id:'matching-slot',professional:'Replacement Stylist',starts_at:alternateDay+'T11:00:00Z',available:true};
  const different={...next,id:'different-slot',service_id:'colour',service:'Colour',professional:'Colour Stylist'};
  const booked={id:'customer-booking',token_number:42,status:'confirmed',source:'self',version:3,slot:original};
  const anonymous={...booked,id:'anonymous-booking',token_number:43,source:'reception'};
  const writes=[];
  let conflict=false;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const url=new URL(req.url());
    const path=url.pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/schedule/catalog'){
      expect(url.searchParams.get('tenant_id')).toBe(tenant.id);
      expect(url.searchParams.get('service')).toBe('Cut');
      return route.fulfill({json:url.searchParams.get('day')===alternateDay?(conflict?[different]:[next,different]):[original]});
    }
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots')return route.fulfill({json:[]});
    if(path==='/schedule/reception-bookings'&&req.method()==='GET')return route.fulfill({json:[booked,anonymous]});
    if(path==='/schedule/reception-bookings/customer-booking/proposals'){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.postDataJSON()).toEqual({slot_id:next.id,expected_version:3});
      writes.push(req.headers()['idempotency-key']);
      expect(writes.at(-1)).toBeTruthy();
      if(scenario==='conflict'){
        conflict=true;
        return route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'This slot is no longer available.'}});
      }
      if(writes.length===1)return route.fulfill({status:503,json:{message:'Temporarily unavailable'}});
      return route.fulfill({status:201,json:{id:'proposal',booking_id:booked.id,current:original,replacement:next,
        expires_at:new Date(Date.now()+3600000).toISOString(),status:'pending'}});
    }
    return route.fulfill({status:404,json:{message:'Not part of the fixture'}});
  });
  await page.goto('/operations?tab=reservations');
  const trigger=page.getByRole('button',{name:'Propose a new time',exact:true});
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const dialog=page.getByRole('dialog',{name:'Propose a new time'});
  await expect(dialog.getByText('No available times for this service',{exact:false})).toBeVisible();
  await dialog.getByRole('button',{name:'Cancel proposal'}).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toEqual([]);
  await trigger.click();
  await dialog.getByLabel(/New appointment date/).fill(alternateDay);
  const candidate=dialog.getByRole('button',{name:/Replacement Stylist/});
  await expect(candidate).toBeVisible();
  await expect(dialog.getByRole('button',{name:/Colour Stylist/})).toHaveCount(0);
  const send=dialog.getByRole('button',{name:'Send proposal to customer'});
  await candidate.focus();
  await candidate.press('Enter');
  await expect(send).toBeDisabled();
  await dialog.getByRole('button',{name:'Review selection'}).click();
  await expect(send).toBeEnabled();
  expect(writes).toEqual([]);
  await send.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  if(scenario==='conflict'){
    await expect(dialog.getByRole('alert')).toContainText('This slot is no longer available.');
    await expect(dialog.getByText('No available times for this service',{exact:false})).toBeVisible();
    await expect(send).toBeDisabled();
    expect(writes).toHaveLength(1);
    return;
  }
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('The original booking stays confirmed until the customer accepts.',{exact:false})).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toBe(writes[0]);
});
}
