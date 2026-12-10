import {expect,test} from '@playwright/test';

for(const width of [320,390]){
  test('reception QR recovers safely with only explicit arrival writes at '+width+'px',async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.addInitScript(()=>{
      window.denyFixtureCamera=false;
      Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:()=>{
        if(!window.denyFixtureCamera)return new Promise(()=>{});
        return Promise.reject(new DOMException('Synthetic denial','NotAllowedError'));
      }}});
    });
    const tenant={id:'qr-recovery-fixture',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'qr-recovery-fixture',user_id:'receptionist',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const code='Appointment '+'w'.repeat(43);
    const preview={token_number:27,service:'Sample consultation',starts_at:'2099-01-02T08:00:00Z',timezone:tenant.timezone};
    const writes=[],lookups=[],pageErrors=[];
    page.on('pageerror',error=>pageErrors.push(error.message));
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path.startsWith('/schedule/appointment-check-in')){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        expect(req.method()).toBe('POST');
        if(path.endsWith('/preview')){
          lookups.push(req.postDataJSON());
          if(lookups.length===1)return route.fulfill({json:{...preview,timezone:'Invalid/Zone'}});
          if(lookups.length===2)return route.fulfill({status:409,json:{
            code:'CHECK_IN_UNAVAILABLE',message:'Appointment code unavailable. Ask for a new code or use manual check-in.',
          }});
          return route.fulfill({json:preview});
        }
        writes.push(req.postDataJSON());
        if(writes.length===1)return route.fulfill({status:409,json:{
          code:'APPOINTMENT_TOO_EARLY',message:'This appointment is too early to start. Check in only instead.',
        }});
        return route.fulfill({json:{token_number:27,status:'checked_in'}});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reception');
    const panel=page.getByRole('region',{name:'Appointment QR at reception'});
    const open=panel.getByRole('button',{name:'Open camera'});
    const codeField=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('button',{name:'Close camera'})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await page.evaluate(()=>{window.denyFixtureCamera=true;});
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('status')).toContainText('Camera permission was denied.');
    await expect(codeField).toBeFocused();
    expect(lookups).toEqual([]);
    expect(writes).toEqual([]);
    await codeField.fill(code);
    await codeField.press('Enter');
    await expect(panel.getByRole('alert')).toContainText('Could not verify this appointment.');
    await expect(panel.getByRole('alert')).toBeFocused();
    await expect(panel.getByRole('button',{name:'Start appointment'})).toHaveCount(0);
    await codeField.press('Enter');
    await expect(panel.getByRole('alert')).toContainText('Appointment code unavailable.');
    await expect(codeField).toHaveValue('');
    await expect(codeField).toBeFocused();
    await codeField.fill(code);
    await codeField.press('Enter');
    await expect(panel.getByRole('heading',{name:'Sample consultation'})).toBeFocused();
    expect(lookups).toEqual([{code},{code},{code}]);
    expect(writes).toEqual([]);
    await panel.getByRole('button',{name:'Start appointment'}).click();
    await expect(panel.getByRole('alert')).toContainText('too early');
    await expect(panel.getByRole('alert')).toBeFocused();
    await expect(panel.getByRole('button',{name:'Check in only'})).toBeEnabled();
    expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
    await panel.screenshot({path:info.outputPath('reception-qr-recovery-'+width+'.png'),animations:'disabled'});
    await panel.getByRole('button',{name:'Check in only'}).click();
    await expect(panel.getByRole('status')).toHaveText('WF-0027 checked in.');
    await expect(panel.getByRole('status')).toBeFocused();
    await panel.getByRole('button',{name:'Scan next'}).click();
    await expect(codeField).toBeFocused();
    expect(writes).toEqual([{code,start_service:true},{code}]);
    expect(pageErrors).toEqual([]);
  });
}
