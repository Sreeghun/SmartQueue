import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`new reservation reference cannot leave a prior booking actionable at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  const tenant={id:'draft-lookup-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'UTC'};
  const session={session_id:'draft-lookup-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const starts=new Date(Date.now()+86400000).toISOString();
  const booking=(number,service)=>({id:'sample-booking-'+number,token_number:number,status:'confirmed',source:'reception',
    version:1,deadline:null,risk:'none',slot:{tenant_id:tenant.id,timezone:'UTC',professional:'Sample professional',service,starts_at:starts,estimated_finish:new Date(Date.parse(starts)+1800000).toISOString()}});
  const one=booking(41,'Previous consultation'),two=booking(42,'Late consultation'),three=booking(43,'Current consultation');
  const reads=[],writes=[];
  let release;
  const late=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/reception-bookings'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      const token=url.searchParams.get('token_number');
      if(!token)return route.fulfill({json:[one]});
      reads.push(token);
      if(token==='42'){await late;return route.fulfill({json:[two]}).catch(()=>{});}
      return route.fulfill({json:[token==='41'?one:three]});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=reservations');
  const panel=page.locator('#ops-bookings');
  const input=panel.getByRole('searchbox',{name:'Booking reference'});
  const find=panel.getByRole('button',{name:'Find booking'});
  const clear=panel.getByRole('button',{name:'Clear lookup'});
  await expect(panel.getByText(/Previous consultation/)).toBeVisible();
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  await input.fill('WF-0041');
  await input.press('Enter');
  await expect(panel.getByText('1 matching booking.')).toBeVisible();
  await expect(panel.getByRole('button',{name:'cancel',exact:true})).toBeVisible();
  await input.fill('WF-0042');
  await expect(panel.getByText(/Previous consultation/)).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'cancel',exact:true})).toHaveCount(0);
  await expect(panel.getByRole('status').filter({hasText:'Select Find booking'})).toBeVisible();
  if(width===320)await input.locator('../..').screenshot({path:info.outputPath('reservation-lookup-edit.png'),animations:'disabled'});
  await input.press('Enter');
  await expect(find).toBeDisabled();
  await input.press('Enter');
  await expect.poll(()=>reads.filter(token=>token==='42').length).toBe(1);
  await input.fill('WF-0043');
  await input.press('Enter');
  release();
  await expect(panel.getByText(/Current consultation/)).toBeVisible();
  await expect(panel.getByText(/Late consultation/)).toHaveCount(0);
  await clear.focus();
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
  await expect(panel.getByText(/Previous consultation/)).toBeVisible();
  expect((await find.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(reads).toEqual(['41','42','43']);
  expect(writes).toEqual([]);
});
