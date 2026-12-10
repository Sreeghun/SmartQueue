import {expect,test} from '@playwright/test';

test('overview distinguishes loading and failure from actual zero and refreshes without moving focus',async({page},info)=>{
  await page.setViewportSize({width:390,height:760});
  const tenant={id:'overview-fixture',name:'Sample Overview Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'overview-fixture',user_id:'overview-member',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:true,can_use_queue:true};
  let slotReads=0,fail,complete;
  const outage=new Promise(resolve=>{fail=resolve;});
  const recovered=new Promise(resolve=>{complete=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([path,req.method()]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(['/services','/schedule/slots','/schedule/professionals','/schedule/reception-bookings'].includes(path)){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
    }
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/schedule/slots'){
      if(++slotReads===1){
        await outage;
        return route.fulfill({status:503,json:{message:'Temporary synthetic outage'}});
      }
      await recovered;
      return route.fulfill({json:[]});
    }
    return route.fulfill({status:404,json:{message:'Outside fixture'}});
  });
  await page.goto('/operations?tab=overview');
  const counts=page.getByRole('region',{name:'Overview counts'});
  const tasks=page.getByRole('region',{name:'Daily reception tasks'});
  await expect(counts.getByRole('status')).toHaveText('Loading overview counts.');
  await expect(counts.getByText('0',{exact:true})).toHaveCount(0);
  await expect(tasks.getByRole('link',{name:/Call the next person/})).toBeVisible();
  fail();
  await expect(counts.getByRole('status')).toHaveText('Overview counts are unavailable. Use Refresh to try again.');
  await expect(counts.getByText('Unavailable',{exact:true})).toHaveCount(4);
  await expect(counts.getByText('0',{exact:true})).toHaveCount(0);
  await counts.screenshot({path:info.outputPath('operations-overview-unavailable.png'),animations:'disabled'});
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect(counts.getByRole('status')).toHaveText('Loading overview counts.');
  await expect(refresh).toBeFocused();
  await expect(tasks.getByRole('link',{name:/Call the next person/})).toBeVisible();
  complete();
  await expect(counts.getByText('0',{exact:true})).toHaveCount(4);
  await expect(counts.getByRole('status')).toHaveText('');
  await expect(refresh).toBeFocused();
  await expect(page.getByLabel('Active business')).toHaveValue(tenant.id);
  await expect.poll(()=>slotReads).toBe(2);
  expect(writes).toEqual([]);
});
