import {expect,test} from '@playwright/test';

for(const width of [320,390])test('rolling rules recover without dropping a draft or replaying a write at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.fontSize='150%'));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2030-01-07T12:00:00Z')});
  const tenant={id:'rolling-recovery-fixture',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'rolling-recovery-fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const service={id:'service-1',name:'Sample consultation',active:true,duration_min:30};
  const professional={id:'professional-1',name:'Sample staff',active:true};
  const rule={id:'rule-1',branch_id:null,resource_id:null,professional_id:professional.id,service_id:service.id,
    first_date:'2030-01-07',opens:'09:00:00',closes:'17:00:00',weekdays:[0,1,2,3,4],break_start:null,break_end:null,
    buffer_min:10,walk_in_every:4,horizon_days:31,closed_dates:[],active:true,next_refresh_at:'2030-01-08T12:00:00Z',
    created:0,existing:3,conflicts:0,skipped_days:0};
  let current=rule;
  let reads=0,release;
  const periodic=new Promise(resolve=>{release=resolve;});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[service]}});
    if(path==='/branches'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals')return route.fulfill({json:[professional]});
    if(path.startsWith('/schedule/recurring')){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if(req.method()==='GET'){
        if(++reads===1)return route.fulfill({json:[{...rule,first_date:'2030-02-30'}]});
        if(reads===3){await periodic;return route.fulfill({status:503,json:{message:'Temporary read outage'}});}
        return route.fulfill({json:[current]});
      }
      writes.push([req.method(),path]);
      if(writes.length===1)return route.fulfill({status:503,json:{message:'Uncertain change'}});
      current={...current,active:path.endsWith('/resume')};
      return route.fulfill({json:current});
    }
    if(req.method()!=='GET')writes.push([req.method(),path]);
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=rolling-schedules');
  const panel=page.locator('#recurring-schedule');
  const refresh=panel.getByRole('button',{name:'Refresh rules'});
  await expect(panel.getByRole('alert')).toContainText('Could not check rolling rules.');
  await expect(panel.getByText('No rolling rules yet.')).toHaveCount(0);
  await refresh.focus();
  await page.keyboard.press('Enter');
  await panel.getByRole('button',{name:'Edit rule'}).click();
  const windowDays=panel.getByLabel('Rolling window (days)');
  const save=panel.getByRole('button',{name:'Save future policy'});
  await windowDays.fill('42');
  await page.clock.fastForward(31000);
  await expect.poll(()=>reads).toBe(3);
  await save.click();
  expect(writes).toEqual([]);
  release();
  await expect(panel.getByRole('alert')).toContainText('Could not check rolling rules.');
  await expect(windowDays).toHaveValue('42');
  await expect(save).toBeDisabled();
  expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
  await panel.evaluate(node=>node.scrollIntoView({block:'start'}));
  await page.screenshot({path:info.outputPath('rolling-schedule-recovery-'+width+'.png'),animations:'disabled'});
  await refresh.click();
  await expect(save).toBeEnabled();
  await expect(windowDays).toHaveValue('42');
  const stop=panel.getByRole('button',{name:'Stop generation'});
  await stop.focus();
  await page.keyboard.press('Enter');
  const review=panel.getByRole('region',{name:'Review generation change'});
  const keep=review.getByRole('button',{name:'Keep current rule'});
  const confirm=review.getByRole('button',{name:'Confirm stop'});
  await expect(keep).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(stop).toBeFocused();
  expect(writes).toEqual([]);
  await page.keyboard.press('Enter');
  current={...current,horizon_days:32};
  await refresh.click();
  await expect(review.getByRole('status')).toContainText('This rule changed.');
  await expect(confirm).toBeDisabled();
  expect(writes).toEqual([]);
  await keep.click();
  await expect(stop).toBeFocused();
  await stop.click();
  await expect(keep).toBeFocused();
  expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await review.screenshot({path:info.outputPath('rolling-confirmation.png'),animations:'disabled'});
  await keep.click();

  await stop.click();
  await panel.getByRole('button',{name:'Confirm stop',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('Could not confirm the change.');
  await expect(refresh).toBeFocused();
  await expect(stop).toBeDisabled();
  await expect(save).toBeDisabled();
  const count=reads;
  await page.clock.fastForward(31000);
  expect(reads).toBe(count);
  expect(writes).toEqual([['POST','/schedule/recurring/rule-1/stop']]);
  await page.keyboard.press('Enter');
  await expect(stop).toBeEnabled();
  await expect(panel.getByRole('heading',{name:'New recurring rule'})).toBeVisible();
  expect(writes).toHaveLength(1);
  await stop.click();
  await panel.getByRole('button',{name:'Confirm stop',exact:true}).click();
  await expect(panel.getByRole('button',{name:'Resume generation'})).toBeVisible();
  await expect(panel.getByText('Automatic generation stopped. Existing intervals remain.')).toBeVisible();
  expect(writes).toEqual(Array.from({length:2},()=>['POST','/schedule/recurring/rule-1/stop']));
  await panel.getByRole('button',{name:'Resume generation'}).click();
  await expect(keep).toBeFocused();
  expect(writes).toHaveLength(2);
  await review.getByRole('button',{name:'Confirm resume'}).click();
  await expect(stop).toBeVisible();
  await expect(panel.getByText('Automatic generation resumed.')).toBeVisible();
  expect(writes).toEqual([['POST','/schedule/recurring/rule-1/stop'],['POST','/schedule/recurring/rule-1/stop'],['POST','/schedule/recurring/rule-1/resume']]);
});
