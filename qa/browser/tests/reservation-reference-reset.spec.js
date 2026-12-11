import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150]]){
  test('erasing a reference restores the reservation board and cancels the lookup at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'sample-reset',name:'Sample studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'sample-reset-session',user_id:'sample-staff',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
    function row(id,token,service){
      return {id,token_number:token,status:'confirmed',source:'reception',version:1,deadline:null,risk:'none',
        slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',service,
          starts_at:'2030-03-04T05:00:00Z',estimated_finish:'2030-03-04T05:30:00Z'}};
    }
    let reads=0,release,settle;
    const writes=[],deferred=new Promise(resolve=>{release=resolve;});
    const firstSettled=new Promise(resolve=>{settle=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/reception-bookings'){
        if(!url.searchParams.has('token_number'))return route.fulfill({json:[row('board',12,'Board fixture')]});
        reads++;
        if(reads===1){
          await deferred;
          await route.fulfill({json:[row('late',73,'Discarded late fixture')]}).catch(()=>{});
          settle();
          return;
        }
        return route.fulfill({json:[row('lookup',73,'Lookup fixture')]}).catch(()=>{});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const panel=page.locator('#ops-bookings');
    const input=panel.getByRole('searchbox',{name:'Booking reference'});
    const find=panel.getByRole('button',{name:'Find booking'});
    const clear=panel.getByRole('button',{name:'Clear lookup'});
    const board=panel.getByText(/Board fixture/),result=panel.getByText(/Lookup fixture/);
    await expect(board).toBeVisible();
    await input.fill('wrong');
    await find.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid','true');
    expect(reads).toBe(0);
    await clear.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid','false');
    await input.fill('WF-0073');
    await input.press('Enter');
    await expect.poll(()=>reads).toBe(1);
    await expect(board).toHaveCount(0);
    await input.fill('');
    await expect(board).toBeVisible();
    await expect(input).toBeFocused();
    await expect(clear).toHaveCount(0);
    release();
    await firstSettled;
    await expect(panel.getByText(/Discarded late fixture/)).toHaveCount(0);
    await input.fill('WF-0073');
    await input.press('Enter');
    await expect(result).toBeVisible();
    await expect(panel.getByRole('heading',{name:'Booking result'})).toBeFocused();
    await clear.click();
    await expect(result).toHaveCount(0);
    await expect(board).toBeVisible();
    await expect(input).toBeFocused();
    expect(await panel.evaluate(el=>{
      const actions=[...el.querySelectorAll('.sq-list article .sq-actions button')].map(button=>button.getBoundingClientRect());
      return {pageFits:document.documentElement.scrollWidth<=innerWidth,panelFits:el.scrollWidth<=el.clientWidth,
        actionsFit:actions.length>0&&actions.every(box=>box.left>=0&&box.right<=innerWidth&&box.height>=44)};
    })).toEqual({pageFits:true,panelFits:true,actionsFit:true});
    await panel.screenshot({path:info.outputPath('reference-reset.png'),animations:'disabled'});
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  });
}
