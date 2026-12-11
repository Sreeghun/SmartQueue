import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`manual offers refresh times out without accepting at ${width}px`,async({page},info)=>{
  const now=Date.now();
  await page.setViewportSize({width,height:820});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date(now)});
  const session={session_id:'synthetic-offer-refresh',user_id:'customer',
    expires_at:new Date(now+3600000).toISOString(),can_use_operations:false,can_use_queue:false};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',
    business:'Sample Studio',service:'Consultation',starts_at:new Date(now+3600000).toISOString(),
    expires_at:new Date(now+600000).toISOString(),timezone:'Asia/Kolkata',status:'offered',version:1};
  let reads=0,release;
  const stalled=new Promise(resolve=>{release=resolve});
  const writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push([req.method(),path]);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/appointment-waitlist/offers'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      const attempt=++reads;
      if(attempt===2)await stalled;
      return route.fulfill({json:{items:attempt===2?[{...offer,business:'Stale example'}]:[offer]}}).catch(error=>{
        if(attempt!==2)throw error;
      });
    }
    if(['/appointment-waitlist/options','/appointment-waitlist'].includes(path))
      return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto('/book');
    await page.addStyleTag({content:'html{font-size:150%!important}'});
    const panel=page.getByRole('region',{name:'Waitlist offers'});
    await panel.getByRole('button',{name:'See appointment offers'}).click();
    const refresh=panel.getByRole('button',{name:'Refresh offers'});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads).toBe(2);
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeDisabled();
    await page.keyboard.press('Enter');
    expect(reads).toBe(2);
    await page.clock.fastForward(8500);
    await expect(panel.getByRole('alert')).toContainText('Could not check appointment offers.');
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeEnabled();
    await expect(panel.getByRole('button',{name:'Review offer',exact:true})).toHaveCount(0);
    if(width===390)await panel.screenshot({path:info.outputPath('synthetic-offer-refresh-timeout.png'),animations:'disabled'});
    release();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads).toBe(3);
    await expect(panel.getByRole('button',{name:'Review offer',exact:true})).toBeVisible();
    await expect(panel.getByText('Stale example')).toHaveCount(0);
    await expect(panel.getByRole('alert')).toHaveCount(0);
    expect(await refresh.evaluate(node=>node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  }finally{release();}
});
