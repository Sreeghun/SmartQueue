import {expect,test} from '@playwright/test';

test('withdrawal review focuses the safe action and requires separate keyboard confirmation',async({page},info)=>{
  await page.setViewportSize({width:390,height:850});
  const tenant={id:'keyboard-tenant',name:'Sample Studio',status:'active',role:'manager',timezone:'UTC'};
  const session={session_id:'keyboard-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const endpoint='/appointment-waitlist/staff/offers';
  const offer={id:'keyboard-offer',slot_id:'synthetic-slot',service_id:'synthetic-service',business:tenant.name,service:'Consultation',
    starts_at:new Date(Date.now()+3600000).toISOString(),expires_at:new Date(Date.now()+600000).toISOString(),timezone:'UTC',
    status:'offered',version:3,auto_reoffer:false};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push({method:req.method(),path,body:req.postDataJSON()});
    if(path===endpoint||path.startsWith(endpoint+'/')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(path===endpoint)return route.fulfill({json:{items:[offer],capped:false}});
      if(path.endsWith('/status'))return route.fulfill({json:{status:'offered'}});
      if(path.endsWith('/withdraw'))return route.fulfill({json:{status:'revoked'}});
    }
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(['/services','/branches','/resources'].includes(path))return route.fulfill({json:{items:[],next_cursor:null}});
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=waitlist');
  const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
  await panel.getByRole('button',{name:'Find active offers'}).click();
  await panel.getByRole('button',{name:/Consultation.*Hold until/}).click();
  const opener=panel.getByRole('button',{name:'Withdraw temporary offer'});
  await expect(opener).toBeEnabled();
  await opener.focus();
  await page.keyboard.press('Enter');
  const keep=panel.getByRole('button',{name:'Keep offer active'});
  await expect(keep).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(opener).toBeFocused();
  expect(writes).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(keep).toBeFocused();
  const review=panel.getByRole('group',{name:'Review offer withdrawal'});
  await expect(review).toBeVisible();
  await review.screenshot({path:info.outputPath('waitlist-withdrawal-review.png'),animations:'disabled'});
  await page.keyboard.press('Tab');
  await expect(review.getByRole('button',{name:'Confirm withdrawal'})).toBeFocused();
  await page.keyboard.press('Enter');
  const status=panel.getByRole('status').filter({hasText:'Offer status: revoked.'});
  await expect(status).toBeFocused();
  expect(writes).toEqual([{method:'PATCH',path:endpoint+'/'+offer.id+'/withdraw',body:{expected_version:offer.version}}]);
});
