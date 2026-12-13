import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,200],[390,175]]) {
  test(`editing a pending reference only opens the newly requested booking at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:720});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'fixture-studio',name:'Sample studio',timezone:'Asia/Kolkata',role:'receptionist',status:'active'};
    const session={session_id:'fixture-staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
    const booking=(id,token_number,service)=>({id,token_number,status:'confirmed',source:'reception',version:1,risk:'none',
      slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',service,
        starts_at:'2030-03-04T05:00:00Z',estimated_finish:'2030-03-04T05:30:00Z'}});
    let release,oldFinished=false;
    const gate=new Promise(resolve=>{release=resolve;});
    const reads=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/reception-bookings'){
        const token=url.searchParams.get('token_number');
        if(!token)return route.fulfill({json:[booking('board',12,'Board fixture')]});
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        reads.push(token);
        if(token==='73'){
          await gate;
          try { await route.fulfill({json:[booking('old',73,'Prior booking fixture')]}); }
          catch(error) {
            if(!/Target page, context or browser has been closed|Invalid InterceptionId/.test(String(error)))throw error;
          } finally { oldFinished=true; }
          return;
        }
        expect(token).toBe('84');
        return route.fulfill({json:[booking('current',84,'Current booking fixture')]});
      }
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/operations?tab=reservations');
      await page.addStyleTag({content:`html{font-size:${zoom}%!important}`});
      const panel=page.locator('#ops-bookings');
      const input=panel.getByRole('searchbox',{name:'Booking reference'});
      const result=panel.getByRole('heading',{name:'Booking result'});
      await expect(panel.getByText(/Board fixture/)).toBeVisible();
      await input.fill('WF-0073');
      await input.press('Enter');
      await expect(panel.getByRole('status').filter({hasText:'Looking up the booking'})).toBeVisible();
      await expect.poll(()=>reads).toEqual(['73']);
      await input.fill('WF-0084');
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport();
      await expect(panel.getByText('Select Find booking to check the new reference.')).toBeVisible();
      await expect(result).toHaveCount(0);
      expect(reads).toEqual(['73']);
      await input.press('Enter');
      await expect(result).toBeFocused();
      await expect(result).toBeInViewport();
      await expect(panel.getByText(/WF-0084 · Sample professional/)).toBeVisible();
      await expect(panel.getByText(/Current booking fixture/)).toBeVisible();
      release();
      await expect.poll(()=>oldFinished).toBe(true);
      await expect(panel.getByText(/Prior booking fixture/)).toHaveCount(0);
      await expect(panel.getByText(/Current booking fixture/)).toBeVisible();
      await expect(result).toBeFocused();
      await expect(result).toBeInViewport();
      expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      expect(reads).toEqual(['73','84']);
      expect(writes).toEqual([]);
    }finally{
      release();
      await page.unrouteAll({behavior:'wait'});
    }
  });
}
