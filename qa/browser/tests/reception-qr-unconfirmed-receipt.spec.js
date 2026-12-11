import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('reception blocks repeat actions when a QR receipt is unconfirmed at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'qr-unconfirmed-business',name:'Sample studio',status:'active',role:'receptionist',timezone:'Asia/Kolkata'};
    const session={session_id:'qr-unconfirmed-session',user_id:'sample-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const sourceCode='Appointment '+'q'.repeat(43),receiptToken=73;
    const appointment={token_number:receiptToken,service:'Sample consultation',starts_at:'2099-10-14T06:15:00Z',timezone:tenant.timezone};
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path.startsWith('/schedule/appointment-check-in')){
        expect(req.method()).toBe('POST');
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        if(path.endsWith('/preview'))return route.fulfill({json:appointment});
        const payload=req.postDataJSON();
        writes.push(payload);
        if(width===320)return route.fulfill({json:{token_number:9999,status:'checked_in',name:'Private fixture name'}});
        if(width===390)return route.fulfill({json:{token_number:receiptToken,status:'checked_in'}});
        return route.abort('failed');
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reception');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const panel=page.getByRole('region',{name:'Appointment QR at reception'});
    const field=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
    await field.fill(sourceCode);
    await field.press('Enter');
    await expect(panel.getByRole('heading',{name:appointment.service})).toBeFocused();
    expect(writes).toEqual([]);
    const start=panel.getByRole('button',{name:'Start appointment'}),check=panel.getByRole('button',{name:'Check in only'});
    const mutation=width===390?start:check;
    await mutation.focus();
    await page.keyboard.press('Enter');
    const recovery=panel.getByRole('region',{name:'Check the visit status'});
    await expect(recovery.getByRole('heading')).toBeFocused();
    await expect(recovery).toContainText('WF-0073');
    await expect(recovery).toContainText('Check Reservations before trying this code again.');
    await expect(panel).not.toContainText(sourceCode);
    await expect(panel).not.toContainText('WF-9999');
    await expect(panel).not.toContainText('Private fixture name');
    await expect(panel.getByText(/checked in\.|appointment started\./)).toHaveCount(0);
    await expect(start).toHaveCount(0);
    await expect(check).toHaveCount(0);
    expect(await recovery.evaluate(el=>{
      const bounds=el.getBoundingClientRect();
      const buttons=[...el.querySelectorAll('button')].map(b=>b.getBoundingClientRect());
      return {page:document.documentElement.scrollWidth<=innerWidth,panel:el.scrollWidth<=el.clientWidth,
        controls:buttons.every(r=>r.left>=bounds.left&&r.right<=bounds.right&&r.height>=44&&r.width>=44),
        noOverlap:buttons[0].right<=buttons[1].left||buttons[0].bottom<=buttons[1].top};
    })).toEqual({page:true,panel:true,controls:true,noOverlap:true});
    await recovery.screenshot({path:info.outputPath('qr-unconfirmed.png'),animations:'disabled'});
    await page.keyboard.press('Enter');
    expect(writes).toEqual([width===390?{code:sourceCode,start_service:true}:{code:sourceCode}]);
    if(width===390){
      await recovery.getByRole('button',{name:'Check Reservations'}).click();
      await expect(page).toHaveURL(/tab=reservations/);
    }else{
      await recovery.getByRole('button',{name:'Scan another code'}).click();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue('');
    }
    expect(writes).toHaveLength(1);
  });
}
