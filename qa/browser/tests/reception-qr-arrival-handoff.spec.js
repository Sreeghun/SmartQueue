import {expect,test} from '@playwright/test';

for(const [width,startNow] of [[320,false],[390,true]]) test(`QR review explains the arrival handoff before a keyboard action at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:860});
  await page.emulateMedia({reducedMotion:'reduce'});
  const code='Appointment '+'a'.repeat(43);
  const actions=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'synthetic-session',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true}});
    if(path==='/tenants')return route.fulfill({json:{items:[{id:'synthetic-studio',name:'Synthetic studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'}]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/appointment-check-in/preview')return route.fulfill({json:{token_number:12,service:'Sample consultation',starts_at:'2099-12-31T08:00:00Z',timezone:'Asia/Kolkata'}});
    if(request.method()!=='GET')actions.push({path,body:request.postDataJSON()});
    if(path==='/schedule/appointment-check-in')return route.fulfill({json:{token_number:12,status:startNow?'serving':'checked_in'}});
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=reception');
  await page.addStyleTag({content:'html{font-size:150%!important}'});
  const panel=page.getByRole('region',{name:'Appointment QR at reception'});
  const field=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
  await field.fill(code);
  await field.press('Enter');
  await expect(panel.getByRole('heading',{name:'Sample consultation'})).toBeFocused();
  const choice=panel.getByRole('group',{name:'Is the professional ready?'});
  const start=choice.getByRole('button',{name:'Start appointment'});
  const arrived=choice.getByRole('button',{name:'Check in only'});
  await expect(start).toHaveAccessibleDescription('Marks the visit Serving. Use when the appointment is due and the professional is ready.');
  await expect(arrived).toHaveAccessibleDescription('Marks the customer Checked in, not Serving. Start the visit later from Reservations.');
  await page.keyboard.press('Tab');
  await expect(start).toBeFocused();
  if(!startNow){
    await page.keyboard.press('Tab');
    await expect(arrived).toBeFocused();
  }
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await choice.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(actions).toEqual([]);
  if(width===390)await choice.screenshot({path:info.outputPath('reception-arrival-choices.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status').filter({hasText:startNow?'appointment started.':'checked in.'})).toBeFocused();
  await expect(panel.getByText(startNow?'This visit is now Serving.':'Service hasn’t started.',{exact:false})).toBeVisible();
  expect(actions).toEqual([{path:'/schedule/appointment-check-in',body:{code,...(startNow?{start_service:true}:{})}}]);
});
