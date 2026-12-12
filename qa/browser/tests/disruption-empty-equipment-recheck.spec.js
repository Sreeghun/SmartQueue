import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`equipment disruption can recheck a verified empty branch at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'equipment-empty-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'equipment-empty-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const branch={id:'branch-west',name:'Sample West Branch',active:true};
    const equipmentReads=[],writes=[];
    let branchReads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/schedule/disruptions')return route.fulfill({json:{items:[],has_more:false}});
      if(p==='/branches'){branchReads++;return route.fulfill({json:{items:[branch],next_cursor:null}});}
      if(p==='/resources'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        equipmentReads.push(url.searchParams.get('branch_id'));
        if(equipmentReads.length===1)return route.fulfill({json:{items:[{id:'archived-scanner',name:'Archived scanner',active:false}],next_cursor:null}});
        if(equipmentReads.length===2)return route.fulfill({json:{items:[],next_cursor:null}});
        await held;
        return route.fulfill({json:{items:[{id:'active-scanner',name:'Current scanner',active:true}],next_cursor:null}});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const summary=page.getByText('Disruption tracker',{exact:true});
    await summary.click();
    const panel=page.locator('details').filter({has:summary});
    const reason=panel.getByLabel('Disruption reason');
    await reason.selectOption('equipment_failure');
    const branchPicker=panel.getByRole('combobox',{name:'Branch',exact:true});
    await branchPicker.selectOption(branch.id);
    const equipment=panel.getByRole('combobox',{name:'Equipment'});
    const recheck=panel.getByRole('button',{name:'Recheck equipment inventory'});
    const record=panel.getByRole('button',{name:'Record disruption'});
    const empty=panel.getByRole('status').filter({hasText:'No active equipment is listed for this branch.'});
    await expect(empty).toBeVisible();
    await expect(equipment).toBeDisabled();
    await expect(equipment).toHaveAccessibleDescription(/No active equipment is listed.*Locations/);
    await expect(record).toBeDisabled();
    const start=panel.getByLabel('Disruption start'),end=panel.getByLabel('Disruption end');
    await start.fill('2030-01-07T10:00');
    await end.fill('2030-01-07T12:00');
    const box=await recheck.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    await recheck.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>equipmentReads.length).toBe(2);
    await expect(empty).toBeVisible();
    await expect(recheck).toBeFocused();
    await expect(record).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect.poll(()=>equipmentReads.length).toBe(3);
    await expect(recheck).toBeDisabled();
    await expect(recheck).toBeFocused();
    await expect(panel.getByRole('status').filter({hasText:'Checking equipment for this branch.'})).toBeVisible();
    await page.keyboard.press('Enter');
    release();
    await expect(equipment).toBeFocused();
    await expect(equipment).toHaveValue('');
    await expect(record).toBeDisabled();
    await expect(reason).toHaveValue('equipment_failure');
    await expect(branchPicker).toHaveValue(branch.id);
    await expect(start).toHaveValue('2030-01-07T10:00');
    await expect(end).toHaveValue('2030-01-07T12:00');
    await equipment.selectOption('active-scanner');
    await expect(record).toBeEnabled();
    expect(equipmentReads).toEqual([branch.id,branch.id,branch.id]);
    expect(branchReads).toBe(1);
    expect(writes).toEqual([]);
  });
}
