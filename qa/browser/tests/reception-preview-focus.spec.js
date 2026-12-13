import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,200],[390,175]])for(const moveFocus of [false,true]){
  test(`pending reception preview ${moveFocus?'preserves manual focus':'focuses the visit review'} at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'sample-studio',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'synthetic-session',user_id:'sample-receptionist',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const code='Appointment '+'w'.repeat(43);
    const preview={token_number:27,service:'Sample consultation',starts_at:'2099-01-02T08:00:00Z',timezone:tenant.timezone};
    let release;
    const pending=new Promise(resolve=>{release=resolve;});
    const lookups=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/appointment-check-in/preview'){
        lookups.push({method:request.method(),body:request.postDataJSON()});
        await pending;
        return route.fulfill({json:preview});
      }
      if(request.method()!=='GET'){writes.push(path);return route.fulfill({status:405,json:{}});}
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/operations?tab=reception');
      await page.evaluate(value=>document.documentElement.style.setProperty('font-size',value+'%','important'),zoom);
      const panel=page.getByRole('region',{name:'Appointment QR at reception'});
      const manual=panel.getByRole('button',{name:'Open Reservations'});
      const input=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
      await input.fill(code);
      await input.press('Enter');
      await expect.poll(()=>lookups).toEqual([{method:'POST',body:{code}}]);
      await expect(input).toBeDisabled();
      if(moveFocus){
        await page.keyboard.press('Tab');
        await expect(manual).toBeFocused();
      }
      release();
      const review=panel.getByRole('heading',{name:preview.service});
      await expect(review).toBeVisible();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await expect(moveFocus?manual:review).toBeFocused();
      await expect(panel.getByText('Reviewing the code does not record arrival.',{exact:false})).toBeVisible();
      expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      expect(lookups).toEqual([{method:'POST',body:{code}}]);
      expect(writes).toEqual([]);
    }finally{release();}
  });
}
