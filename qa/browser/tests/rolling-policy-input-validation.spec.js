import {expect,test} from '@playwright/test';

for(const width of [320,390])test('rolling policy validates a complete same-day schedule before saving at '+width+'px',async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.fontSize='150%'));
  const professional={id:'professional-1',name:'Sample staff',active:true};
  const service={id:'service-1',name:'Sample consultation',active:true,duration_min:30};
  let rule={id:'rule-1',branch_id:null,resource_id:null,professional_id:professional.id,service_id:service.id,
    first_date:'2030-01-07',opens:'09:00:00',closes:'17:00:00',weekdays:[0,1,2,3,4],break_start:'13:00:00',break_end:'14:00:00',
    buffer_min:10,walk_in_every:4,horizon_days:31,closed_dates:[],active:false,next_refresh_at:'2030-01-08T12:00:00Z',
    created:0,existing:3,conflicts:0,skipped_days:0};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
    if(request.method()!=='GET'){
      writes.push([request.method(),path,request.postDataJSON()]);
      expect(path).toBe('/schedule/recurring/rule-1');
      rule={...rule,...writes.at(-1)[2]};
      return route.fulfill({json:rule});
    }
    const answers={
      '/auth/web/session':{session_id:'sample-session',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true},
      '/tenants':{items:[{id:'sample-studio',name:'Sample studio',role:'manager',timezone:'Asia/Kolkata',status:'active'}]},
      '/schedule/professionals':[professional],
      '/services':{items:[service]},'/schedule/recurring':[rule],
      '/branches':{items:[],next_cursor:null},'/resources':{items:[],next_cursor:null}
    };
    return route.fulfill({json:answers[path]??[]});
  });
  await page.goto('/operations?tab=rolling-schedules');
  const panel=page.locator('#recurring-schedule');
  await expect(panel.getByText(/Rule hours: Mon, Tue, Wed, Thu, Fri.*Asia\/Kolkata/)).toBeVisible();
  await panel.getByRole('button',{name:'Edit rule'}).press('Enter');
  const close=panel.getByLabel('Closes');
  const breakEnd=panel.getByLabel('Break ends');
  const save=panel.getByRole('button',{name:'Save future policy'});
  const issue=panel.getByRole('alert');
  await close.fill('08:00');
  await save.press('Enter');
  await expect(issue).toContainText('Closing time must be after opening time');
  await expect(close).toBeFocused();
  await close.fill('17:00');
  await breakEnd.fill('');
  await save.press('Enter');
  await expect(issue).toContainText('Enter both break times or leave both blank');
  await expect(breakEnd).toBeFocused();
  await breakEnd.fill('18:00');
  await save.press('Enter');
  await expect(issue).toContainText('Choose a break inside working hours');
  await expect(panel.getByLabel('Break begins')).toBeFocused();
  await breakEnd.fill('14:00');
  for(const day of ['Mon','Tue','Wed','Thu','Fri'])await panel.getByRole('checkbox',{name:day,exact:true}).uncheck();
  await save.press('Enter');
  await expect(issue).toContainText('Select at least one working weekday');
  await expect(panel.getByRole('checkbox',{name:'Mon',exact:true})).toBeFocused();
  expect(writes).toEqual([]);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===390)await panel.locator('article').screenshot({path:info.outputPath('synthetic-rolling-hours.png'),animations:'disabled'});
  await page.keyboard.press('Space');
  await save.press('Enter');
  await expect(panel.getByText(/Rule saved/)).toBeVisible();
  expect(writes).toEqual([['PATCH','/schedule/recurring/rule-1',expect.objectContaining({
    weekdays:[0],opens:'09:00',closes:'17:00',break_start:'13:00',break_end:'14:00'
  })]]);
  await expect(panel.getByRole('button',{name:'Resume generation'})).toBeVisible();
});
