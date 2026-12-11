import {expect,test} from '@playwright/test';

const removed={id:'31883db4-e390-4d0c-9b74-20bee9a960ff',name:'LongExampleName'.repeat(10),category:'Consultation'.repeat(6)};
const retained={...removed,id:'31883db4-e390-4d0c-9b74-20bee9a960fe',name:'Remaining Sample Studio'};
for(const width of [320,390])test(`confirmed saved business removal remains clear if refresh fails at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  const session={session_id:'saved-reconcile-session',user_id:'customer',expires_at:'2099-01-01T00:00:00Z',
    can_use_operations:false,can_use_queue:false};
  const writes=[];
  let reads=0,release;
  const reconciliation=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/account/favorites'){
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      reads++;
      if(reads===1)return route.fulfill({json:[removed,retained]});
      if(reads===2){
        await reconciliation;
        return width===320?route.fulfill({status:503,json:{message:'Temporary outage'}}):route.fulfill({json:[{...removed,id:removed.id.toUpperCase()},retained]});
      }
      return route.fulfill({json:[retained]});
    }
    if(path==='/account/favorites/'+removed.id){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      writes.push([req.method(),req.postDataJSON()]);
      return route.fulfill({json:{saved:false}});
    }
    if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto('/account#saved-businesses');
  const panel=page.getByRole('region',{name:'Saved businesses'});
  await expect(panel.getByText(removed.name,{exact:true})).toBeVisible();
  await page.addStyleTag({content:'html {font-size:150% !important;}'});
  const remove=panel.getByRole('button',{name:'Remove '+removed.name+' from saved businesses'});
  const profile=panel.getByRole('link',{name:'Open '+removed.name+' profile'});
  const refresh=panel.getByRole('button',{name:'Refresh saved businesses'});
  expect(await profile.locator('../..').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Business removed. Refreshing the remaining saved list…');
  await expect(refresh).toBeFocused();
  await expect(remove).toHaveCount(0);
  release();
  await expect(panel.getByRole('alert')).toHaveText(width===320
    ?'Business removed. The remaining saved list could not be loaded. Try refreshing.'
    :'Removal was acknowledged, but the refreshed list still includes that business. Refresh to check its current status.');
  if(width===390)await panel.screenshot({path:info.outputPath('saved-businesses-contradiction.png'),animations:'disabled'});
  await expect(panel.getByRole('link',{name:/Open .* profile/})).toHaveCount(0);
  await expect(panel.getByText('No saved businesses yet.')).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('link',{name:'Open '+retained.name+' profile'})).toBeVisible();
  await expect(profile).toHaveCount(0);
  await expect(refresh).toBeFocused();
  expect(reads).toBe(3);
  expect(writes).toEqual([['POST',{saved:false}]]);
  const row=panel.locator('article');
  expect(await row.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect((await panel.getByRole('button',{name:'Remove '+retained.name+' from saved businesses'}).boundingBox()).height).toBeGreaterThanOrEqual(44);
  if(width===320)await panel.screenshot({path:info.outputPath('saved-businesses-reconciled.png'),animations:'disabled'});
});
