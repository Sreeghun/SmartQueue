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
