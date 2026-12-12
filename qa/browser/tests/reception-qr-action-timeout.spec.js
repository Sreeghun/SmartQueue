import {expect,test} from '@playwright/test';

for(const [width,text,start] of [[320,200,false],[390,175,true],[1280,125,false]]) {
  test(`reception treats an unanswered QR action as uncertain at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install();
    const tenant={id:'reception-action-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'reception-action-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const code='Appointment '+'m'.repeat(43);
    const actions=[];
    let boardReads=0;
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/appointment-check-in/preview')return route.fulfill({json:{
        token_number:12,service:'Sample consultation',starts_at:'2099-12-31T08:00:00Z',timezone:tenant.timezone}});
      if(path==='/schedule/appointment-check-in'){
        actions.push(req.postDataJSON());
        await held;
        return route.fulfill({json:{token_number:12,status:start?'serving':'checked_in'}}).catch(()=>{});
      }
      if(path==='/schedule/reception-bookings')boardReads++;
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reception');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.getByRole('region',{name:'Appointment QR at reception'});
    const field=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
    await field.fill(code);
    await field.press('Enter');
    const heading=panel.getByRole('heading',{name:'Sample consultation'});
    await expect(heading).toBeFocused();
    await expect.poll(()=>boardReads).toBeGreaterThan(0);
    const initial=boardReads;
    const action=panel.getByRole('button',{name:start?'Start appointment':'Check in only'});
    await action.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>actions.length).toBe(1);
    await expect(action).toHaveAttribute('aria-disabled','true');
    await page.clock.fastForward(15_001);
    const recovery=panel.getByRole('region',{name:'Check the visit status'});
    await expect(recovery.getByRole('heading')).toBeFocused();
    await expect(recovery).toContainText('WF-0012');
    await expect(recovery).toContainText('Check Reservations before trying this code again.');
    await expect(action).toHaveCount(0);
    await expect.poll(()=>boardReads).toBeGreaterThan(initial);
    release();
    await expect(recovery).toBeVisible();
    await expect(panel.getByText(/appointment started\.|WF-0012 checked in\./)).toHaveCount(0);
    expect(actions).toEqual([{code,...(start?{start_service:true}:{})}]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await recovery.getByRole('button',{name:'Check Reservations'}).click();
    await expect(page.getByRole('heading',{name:'Bookings & service progress'})).toBeVisible();
    expect(actions).toHaveLength(1);
  });
}
