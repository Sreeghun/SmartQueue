import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`unavailable offer slot has an explicit read-only recovery at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const tenant={id:'staff-offer-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'offer-slot-session',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const day='2030-01-08';
    const first={id:'first-slot',tenant_id:tenant.id,service:'ExtendedSyntheticConsultationService'.repeat(3),
      professional:'ExtendedSampleProfessionalName'.repeat(3),branch_name:'Sample Branch',
      starts_at:day+'T08:00:00Z',timezone:tenant.timezone,allocation:'appointment',published:true,available:true};
    const fresh={...first,id:'replacement-slot',starts_at:day+'T09:00:00Z'};
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    const loads=[],previews=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/schedule/catalog'){
        loads.push([url.searchParams.get('tenant_id'),url.searchParams.get('day')]);
        if(loads.length===1)return route.fulfill({json:[first]});
        await held;
        return route.fulfill({json:[fresh]});
      }
      if(p==='/appointment-waitlist/staff/offers/preview'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        previews.push(url.searchParams.get('slot_id'));
        return route.fulfill({json:{status:previews.length===2?'unavailable':'eligible',
          expired_offers:0,other_closed_offers:0,history_capped:false}});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=waitlist');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.getByRole('region',{name:'Offer an appointment from the waitlist'});
    const date=panel.getByLabel(/Offer appointment date/);
    const load=panel.getByRole('button',{name:'Load available slots'});
    const choose=panel.getByLabel('Appointment slot');
    const preview=panel.getByRole('button',{name:'Preview next eligible offer'});
    const offer=panel.getByRole('button',{name:'Create temporary offer'});
    const consent=panel.getByRole('checkbox',{name:'Allow one automatic replacement offer'});
    await date.fill(day);
    await load.click();
    await choose.selectOption(first.id);
    await preview.click();
    await consent.check();
    await preview.click();
    await expect(panel.getByText(/This slot is no longer available/)).toBeVisible();
    await expect(offer).toBeDisabled();
    await expect(consent).toHaveCount(0);

    const refresh=panel.getByRole('button',{name:'Refresh slots for this date'});
    const box=await refresh.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await refresh.focus();
    await page.keyboard.press('Enter');
    const loading=panel.getByRole('button',{name:'Loading available slots'});
    await expect(loading).toBeFocused();
    await expect(loading).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(choose).toHaveCount(0);
    expect(writes).toEqual([]);
    release();
    await expect(load).toBeFocused();
    await expect(date).toHaveValue(day);
    await expect(choose).toHaveValue('');
    await expect(choose.locator('option[value="'+first.id+'"]')).toHaveCount(0);
    await expect(offer).toBeDisabled();
    await choose.selectOption(fresh.id);
    await preview.click();
    await expect(consent).not.toBeChecked();
    expect(loads).toEqual([[tenant.id,day],[tenant.id,day]]);
    expect(previews).toEqual([first.id,first.id,fresh.id]);
    expect(writes).toEqual([]);
  });
}
