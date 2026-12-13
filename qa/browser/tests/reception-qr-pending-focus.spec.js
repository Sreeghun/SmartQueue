import {expect,test} from '@playwright/test';

for (const [width,text,startNow] of [[320,200,false],[390,175,true]]) {
  test(`reception keeps the arrival action in context while pending at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:'reduce'});
    const code='Appointment '+'o'.repeat(43);
    const service='CardiopulmonaryRehabilitationAndMobilityAssessment'.repeat(2);
    const writes=[],lookups=[];
    let release,finishBoard;
    let slotReads=0;
    const boardHeld=new Promise(resolve=>{finishBoard=resolve;});
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**', async route => {
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:{
        session_id:'arrival-fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true,
      }});
      if(path==='/tenants')return route.fulfill({json:{items:[
        {id:'arrival-studio',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'},
      ]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        if(++slotReads>1&&startNow)await boardHeld;
        return route.fulfill({json:[{id:'fixture-interval',available:true,service:'Sample consultation',
          professional:'Sample staff',starts_at:'2099-12-31T09:00:00Z',timezone:'Asia/Kolkata',allocation:'appointment'}]});
      }
      if(path==='/schedule/appointment-check-in/preview'){
        lookups.push(req.postDataJSON());
        return route.fulfill({json:{token_number:31,service,starts_at:'2099-12-31T08:00:00Z',timezone:'Asia/Kolkata'}});
      }
      if(path==='/schedule/appointment-check-in'){
        writes.push(req.postDataJSON());
        await held;
        return route.fulfill({json:{token_number:31,status:startNow?'serving':'checked_in'}});
      }
      return route.fulfill({json:[]});
    });

    try{
      await page.goto('/operations?tab=reception');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const panel=page.getByRole('region',{name:'Appointment QR at reception'});
      const input=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
      await input.fill(code);
      await input.press('Enter');
      await expect(panel.getByRole('heading',{name:service})).toBeFocused();
      const start=panel.getByRole('button',{name:'Start appointment'});
      const check=panel.getByRole('button',{name:'Check in only'});
      const action=startNow?start:check;
      await expect(panel.getByText('Reviewed as Confirmed. Reviewing the code does not record arrival.')).toBeVisible();
      expect(lookups).toEqual([{code}]);
      expect(writes).toEqual([]);
      await action.focus();
      await page.keyboard.press('Enter');
      await expect.poll(()=>writes.length).toBe(1);
      await expect(action).toBeFocused();
      await expect(start).toBeDisabled();
      await expect(check).toBeDisabled();
      await expect(panel.getByRole('status')).toHaveText('Updating visit…');
      await page.keyboard.press('Enter');
      const manual=page.getByLabel('Reserved interval');
      if(startNow) {
        await expect(manual).toBeEnabled();
        await manual.focus();
        await expect(manual).toBeFocused();
      }
      release();
      const receipt=panel.getByRole('status').filter({hasText:startNow?'appointment started.':'checked in.'});
      await expect(receipt).toBeVisible();
      if(startNow){
        await expect(page.getByText('Checking available reception times.')).toBeVisible();
        await expect(manual).toBeFocused();
        await expect(manual).toBeDisabled();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(manual).toHaveValue('');
        await expect(page.getByRole('button',{name:'Confirm reception reservation'})).toBeDisabled();
        expect(writes).toHaveLength(1);
        finishBoard();
        await expect(manual).toBeEnabled();
        await expect(manual).toBeFocused();
      }else await expect(receipt).toBeFocused();
      expect(writes).toEqual([startNow?{code,start_service:true}:{code}]);
      const open=panel.getByRole('button',{name:'Open Reservations'});
      const next=panel.getByRole('button',{name:'Scan next'});
      const [a,b]=await Promise.all([open.boundingBox(),next.boundingBox()]);
      for(const r of [a,b]){
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x+r.width).toBeLessThanOrEqual(width);
        expect(r.height).toBeGreaterThanOrEqual(44);
      }
      expect(a.x+a.width<=b.x || a.y+a.height<=b.y).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }finally{release();finishBoard();await page.unrouteAll({behavior:'wait'});}
  });
}
