import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`week overview fits touch targets and distinguishes the selected day state at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
  const tenant={id:'week-navigation-tenant',name:'Sample Studio',role:'receptionist',timezone:'UTC',status:'active'};
  const session={session_id:'week-navigation-session',user_id:'calendar-staff',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:true,can_use_queue:true};
  const writes=[],reads=[];
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
    if(req.method()!=='GET')writes.push(path);
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/slots'){
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      const day=url.searchParams.get('day');
      reads.push(day);
      if(day==='2030-01-08'){
        await pending;
        return route.fulfill({status:503,json:{message:'Temporary outage'}});
      }
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=calendar');
  const calendar=page.getByRole('region',{name:'Appointment calendar'});
  await expect(calendar.getByText(/No loaded intervals/)).toBeVisible();
  await page.addStyleTag({content:'html {font-size:125% !important;}'});
  const days=calendar.locator('[aria-label="Choose business date"]');
  const tiles=days.getByRole('button');
  await expect(tiles).toHaveCount(7);
  const geometry=await tiles.evaluateAll(nodes=>nodes.map(el=>{const {width,height,top}=el.getBoundingClientRect();return {width,height,top};}));
  expect(geometry.every(tile=>tile.width>=44&&tile.height>=44)).toBe(true);
  expect(new Set(geometry.map(tile=>tile.top)).size).toBe(2);
  expect(await days.getAttribute('role')).toBe('group');
  const monday=tiles.nth(0),tuesday=tiles.nth(1),wednesday=tiles.nth(2);
  await expect(monday).toContainText('0 loaded');
  await tuesday.focus();
  await page.keyboard.press('Enter');
  await expect(tuesday).toHaveAttribute('aria-pressed','true');
  await expect(tuesday).toContainText('Loading');
  await expect(monday).toContainText('Not loaded');
  await expect(tuesday).toBeFocused();
  release();
  await expect(tuesday).toContainText('Unavailable');
  await expect(calendar.getByRole('alert')).toContainText('Couldn’t load this date’s intervals.');
  await expect(tuesday).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(wednesday).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(wednesday).toHaveAttribute('aria-pressed','true');
  await expect(wednesday).toContainText('0 loaded');
  await expect(calendar.getByRole('status').filter({hasText:'No loaded intervals'})).toBeVisible();
  await expect(wednesday).toBeFocused();
  expect(await days.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(reads).toEqual(['2030-01-07','2030-01-08','2030-01-09']);
  expect(writes).toEqual([]);
  if(width===320)await days.screenshot({path:info.outputPath('calendar-two-row-week.png'),animations:'disabled'});
});
