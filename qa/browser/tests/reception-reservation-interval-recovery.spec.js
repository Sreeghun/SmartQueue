import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`reception does not restore withdrawn time selection at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const tenant={id:'desk-refresh-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'UTC'};
    const session={session_id:'desk-refresh-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const day='2030-01-07';
    const common={tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',service:'Sample consultation',
      branch_name:'Sample branch',available:true,allocation:'appointment',published:true,duration_min:30,buffer_min:0};
    const selected={...common,id:'selected-slot',starts_at:day+'T11:00:00Z'};
    const alternate={...common,id:'alternate-slot',starts_at:day+'T12:00:00Z'};
    const reads=[],writes=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        reads.push(url.searchParams.get('day'));
        if(reads.length===2){
          await held;
          return route.fulfill({json:[{...selected,available:false},alternate]});
        }
        return route.fulfill({json:[selected,alternate]});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=reception');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const reception=page.locator('#reception-form');
    const form=reception.locator('form').filter({has:page.getByLabel('Reserved interval')});
    const picker=form.getByLabel('Reserved interval');
    const deadline=form.getByLabel(/Finish by/);
    const risk=form.getByRole('checkbox',{name:'Customer accepts deadline risk if applicable'});
    const confirm=form.getByRole('button',{name:'Confirm reception reservation'});
    await picker.selectOption(selected.id);
    await deadline.fill(day+'T13:10');
    await risk.check();
    await expect(confirm).toBeEnabled();
    const refresh=page.getByRole('button',{name:'Refresh',exact:true});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads.length).toBe(2);
    await expect(confirm).toBeDisabled();
    await expect(form.getByText('Checking available reception times.')).toBeVisible();
    release();
    await expect(form.getByText(/The selected interval is no longer available/)).toBeVisible();
    await expect(picker).toHaveValue('');
    await expect(risk).not.toBeChecked();
    await expect(risk).toBeDisabled();
    await expect(deadline).toHaveValue(day+'T13:10');
    await expect(confirm).toBeDisabled();
    await expect(refresh).toBeFocused();
    expect(writes).toEqual([]);

    await page.keyboard.press('Enter');
    await expect(picker.locator('option[value="'+selected.id+'"]')).toHaveCount(1);
    await expect(picker).toHaveValue('');
    await expect(confirm).toBeDisabled();
    await picker.selectOption(alternate.id);
    await expect(confirm).toBeEnabled();
    await expect(risk).not.toBeChecked();
    await expect(deadline).toHaveValue(day+'T13:10');
    await expect(form.getByText(/The selected interval is no longer available/)).toHaveCount(0);
    expect(reads).toEqual([day,day,day]);
    expect(writes).toEqual([]);
    const box=await confirm.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await form.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
