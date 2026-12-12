import {expect,test} from '@playwright/test';

test('reference lookup uses the active business only and never changes a reservation',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const day1=new Date(Date.now()+86400000).toISOString();
  const day2=new Date(Date.now()+86400000+1800000).toISOString();
  const companies=['sample-east','sample-west'].map((id,index)=>({
    id,name:index?'Sample West':'Sample East',role:'receptionist',status:'active',timezone:'Asia/Kolkata',
  }));
  const row=(tenant,name,number)=>({
    id:tenant+'-'+number,token_number:number,status:'confirmed',source:'reception',deadline:null,risk:'none',version:1,
    slot:{tenant_id:tenant,timezone:'Asia/Kolkata',professional:'Sample staff',service:name,starts_at:day1,estimated_finish:day2},
  });
  const reads=[],writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({json:{session_id:'reference-session',user_id:'reference-user',
      expires_at:day1,can_use_operations:true,can_use_queue:true}});
    if(path.endsWith('/tenants'))return route.fulfill({json:{items:companies}});
    if(path.endsWith('/schedule/reception-bookings')){
      const tenant=req.headers()['x-tenant-id'];
      reads.push(tenant);
      expect(req.headers()['x-winterfell-session']).toBe('reference-session');
      const recent=tenant==='sample-east'?[row(tenant,'East haircut',1),row(tenant,'East colour',10)]:[row(tenant,'West haircut',1)];
      const token=url.searchParams.get('token_number');
      if(token==='888')return route.fulfill({status:503,json:{}});
      const history=tenant==='sample-east'?[...recent,row(tenant,'Older East visit',77)]:recent;
      return route.fulfill({json:token?history.filter(record=>String(record.token_number)===token):recent});
    }
    return route.fulfill({json:path.endsWith('/services')?{items:[]}:[]});
  });
  await page.goto('/operations?tab=reservations');
  const active=page.getByRole('combobox',{name:'Active business',exact:true});
  await expect(active).toHaveValue('sample-east');
  const reservations=page.locator('#ops-bookings');
  await expect(reservations.getByText(/East colour/)).toBeVisible();
  const input=reservations.getByRole('searchbox',{name:'Booking reference'});
  const find=reservations.getByRole('button',{name:'Find booking'});
  await input.fill('wf-0001');
  await input.press('Enter');
  await expect(reservations.getByText('1 matching booking.')).toBeVisible();
  await expect(reservations.getByText(/East haircut/)).toBeVisible();
  await expect(reservations.getByText(/East colour/)).toHaveCount(0);
  await input.fill('WF-0');
  await find.click();
  await expect(reservations.getByRole('alert')).toContainText('Enter a booking reference');
  await input.fill('222');
  await find.click();
  await expect(reservations.getByText('No matching reference for this business.')).toBeVisible();
  await reservations.getByRole('button',{name:'Clear lookup'}).click();
  await expect(reservations.getByText(/East colour/)).toBeVisible();
  await input.fill('WF-0077');
  await find.click();
  await expect(reservations.getByText(/Older East visit/)).toBeVisible();
  await expect(reservations.getByText(/This result is not on the current reservations board/)).toBeVisible();
  await expect(reservations.getByRole('button',{name:'cancel',exact:true})).toHaveCount(0);
  await input.fill('888');
  await find.click();
  await expect(reservations.getByRole('alert')).toContainText('Could not look up this booking.');
  await expect(reservations.getByText(/Older East visit/)).toHaveCount(0);
  await active.selectOption('sample-west');
  await expect(input).toHaveValue('');
  await expect(reservations.getByText(/West haircut/)).toBeVisible();
  await expect(reservations.getByText(/East haircut/)).toHaveCount(0);
  expect(reads).toContain('sample-east');
  expect(reads).toContain('sample-west');
  expect(writes).toEqual([]);
});
