import {expect,test} from '@playwright/test';

for (const width of [320,390]) test(`staff can add and remove a draft hours range using the keyboard at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:800});
  await page.emulateMedia({reducedMotion:'reduce'});
  const branch='11111111-1111-4111-8111-111111111111';
  const tenant={id:'hours-fixture',name:'Sample Branch Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
  const session={session_id:'hours-fixture',user_id:'hours-member',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([req.method(),path]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services'||path==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path==='/branches')return route.fulfill({json:{items:[
      {id:branch,name:'Central Studio',active:true,version:2,timezone:'Asia/Kolkata',
        opening_hours:[{weekday:0,opens_at:'09:00',closes_at:'12:00'}]},
    ],next_cursor:null}});
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:'html{font-size:150%}'});
  await page.locator('#locations-inventory > summary').click();
  await page.getByText('Branch opening hours',{exact:true}).click();
  const form=page.getByRole('form',{name:'Opening hours for Central Studio'});
  const add=form.getByRole('button',{name:'Add a second time range for Monday'});
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(form.getByLabel('Monday second opening')).toBeFocused();
  await form.getByLabel('Monday second opening').fill('22:00');
  await form.getByLabel('Monday second closing').fill('02:00');
  await expect(form.getByText('Closes the next day at 02:00.')).toBeVisible();
  const remove=form.getByRole('button',{name:'Remove the second time range for Monday'});
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(add).toBeFocused();
  await expect(form.getByLabel('Monday opens')).toHaveValue('09:00');
  await expect(form.getByLabel('Monday closes')).toHaveValue('12:00');
  await expect(form.getByLabel('Monday second opening')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  expect(writes).toEqual([]);
  if(width===390)await add.screenshot({path:info.outputPath('hours-add-focus.png')});
});
