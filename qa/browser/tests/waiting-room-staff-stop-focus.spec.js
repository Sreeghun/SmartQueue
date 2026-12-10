import {expect,test} from '@playwright/test';

test('staff waiting-room check announces read progress and restores focus after stopping',async({page},info)=>{
  await page.setViewportSize({width:320,height:800});
  const business={id:'stop-display-business',name:'Sample Studio',role:'owner',timezone:'UTC',status:'active'};
  const session={session_id:'stop-display-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
  const service={id:'display-service',name:'Synthetic consultation',active:true};
  const lane={id:'stop-display-lane',service_id:service.id,business_date:new Date().toISOString().slice(0,10),status:'open',version:1};
  const key='v'.repeat(43);
  const stations=[{counter:'Counter 1',internal_name:'S'.repeat(60)}];
  const active={enabled:true,expires_at:new Date(Date.now()+600000).toISOString(),stations};
  const inactive={enabled:false,expires_at:null,stations};
  const calls=[];
  let releaseStop,releaseCheck;
  const stopping=new Promise(resolve=>{releaseStop=resolve;});
  const checking=new Promise(resolve=>{releaseCheck=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[business]}});
    if(path==='/services')return route.fulfill({json:{items:[service]}});
    if(path==='/queue/sessions')return route.fulfill({json:[lane]});
    if(path==='/queue/sessions/'+lane.id+'/display'){
      expect(req.headers()['x-tenant-id']).toBe(business.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      calls.push(req.method());
      if(req.method()==='DELETE'){
        await stopping;
        return route.fulfill({json:inactive});
      }
      if(req.method()==='POST')return route.fulfill({json:{...active,display_key:key}});
      if(calls.length===1)await checking;
      return route.fulfill({json:inactive});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/queue');
  await page.getByText('Service queue sessions',{exact:true}).click();
  await page.getByText('Waiting-room display',{exact:true}).click();
  const panel=page.locator('details').filter({has:page.getByText('Waiting-room display',{exact:true})}).last();
  const check=panel.getByRole('button',{name:'Check display',exact:true});
  const stop=panel.getByRole('button',{name:'Stop display',exact:true});
  const link=panel.getByRole('link',{name:'Open waiting-room display'});
  await check.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Checking waiting-room display status.');
  await expect(check).toBeFocused();
  await page.keyboard.press('Enter');
  releaseCheck();
  await expect(panel.getByRole('status')).toHaveText('The display is off.');
  await panel.getByRole('button',{name:'Enable display',exact:true}).click();
  await expect(link).toBeVisible();
  await expect(panel).not.toContainText(key);
  await stop.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Updating waiting-room display.');
  await expect(stop).toBeFocused();
  await expect(link).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Copy link'})).toHaveCount(0);
  await page.keyboard.press('Enter');
  releaseStop();
  await expect(panel.getByRole('status')).toHaveText('Waiting-room display stopped.');
  await expect(check).toBeFocused();
  await expect(panel).not.toContainText(key);
  await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(calls).toEqual(['GET','POST','DELETE']);
  await panel.screenshot({path:info.outputPath('waiting-room-display-stopped.png'),animations:'disabled'});
});
