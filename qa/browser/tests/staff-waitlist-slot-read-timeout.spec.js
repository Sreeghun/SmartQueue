import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`staff can explicitly retry a stalled slot read at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install({time:new Date('2030-01-07T08:00:00Z')});
    const tenant={id:'slot-timeout-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'slot-timeout-session',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const day='2030-01-08';
    const slot=(id,time)=>({id,tenant_id:tenant.id,service:'Synthetic Consultation',professional:'Sample Professional',
      branch_name:'Sample Branch',starts_at:day+'T'+time+':00Z',timezone:tenant.timezone,
      allocation:'appointment',published:true,available:true});
    const first=slot('first-slot','08:00'),late=slot('late-slot','10:00'),fresh=slot('fresh-slot','11:00');
    let release,lateFinished;
    const held=new Promise(resolve=>{release=resolve;});
    const lateDone=new Promise(resolve=>{lateFinished=resolve;});
    const loads=[],previewIds=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/schedule/catalog'){
        loads.push([url.searchParams.get('tenant_id'),url.searchParams.get('day')]);
        if(loads.length===1)return route.fulfill({json:[first]});
        if(loads.length===2){
          await held;
          try{await route.fulfill({json:[late]});}
          catch{/* Expected when the timed-out client has aborted. */}
          finally{lateFinished();}
          return;
        }
        return route.fulfill({json:[fresh]});
      }
      if(p==='/appointment-waitlist/staff/offers/preview'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        previewIds.push(url.searchParams.get('slot_id'));
        return route.fulfill({json:{status:'eligible',expired_offers:0,other_closed_offers:0,history_capped:false}});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=waitlist');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
    const date=panel.getByLabel(/Offer appointment date/);
    const load=panel.getByRole('button',{name:'Load available slots'});
    const loading=panel.getByRole('button',{name:'Loading available slots'});
    const choose=panel.getByLabel('Appointment slot');
    const preview=panel.getByRole('button',{name:'Preview next eligible offer'});
    const consent=panel.getByRole('checkbox',{name:'Allow one automatic replacement offer'});
    await date.fill(day);
    await load.click();
    await choose.selectOption(first.id);
    await preview.click();
    await consent.check();
    await load.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>loads.length).toBe(2);
    await expect(loading).toBeFocused();
    await expect(loading).toBeDisabled();
    await expect(choose).toHaveCount(0);
    await expect(consent).toHaveCount(0);
    await page.keyboard.press('Enter');
    await page.clock.fastForward(10_001);
    const alert=panel.getByRole('alert');
    await expect(alert).toContainText('Loading appointment slots timed out. Your date is still selected.');
    await expect(load).toBeFocused();
    await expect(load).toBeEnabled();
    await expect(date).toHaveValue(day);
    await expect(choose).toHaveCount(0);
    expect(loads).toEqual([[tenant.id,day],[tenant.id,day]]);
    expect(writes).toEqual([]);

    await page.keyboard.press('Enter');
    await expect(choose.locator('option[value="'+fresh.id+'"]')).toHaveCount(1);
    release();
    await lateDone;
    await expect(choose.locator('option[value="'+late.id+'"]')).toHaveCount(0);
    await expect(choose).toHaveValue('');
    await expect(consent).toHaveCount(0);
    await expect(load).toBeFocused();
    await expect(panel.getByRole('button',{name:'Create temporary offer'})).toBeDisabled();
    await choose.selectOption(fresh.id);
    await preview.click();
    await expect(consent).not.toBeChecked();
    expect(loads).toEqual([[tenant.id,day],[tenant.id,day],[tenant.id,day]]);
    expect(previewIds).toEqual([first.id,fresh.id]);
    expect(writes).toEqual([]);
    const box=await load.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
