import {expect,test} from '@playwright/test';

for(const [width,textSize] of [[320,200],[390,150],[1280,100]]){
  test(`renewal cutoff follows only the verified UTC snapshot at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    const methods=[];
    const base={asOf:'2030-03-28T23:59:12.123456Z',active:3,grace:2,expired:5,noPaidPeriod:1,activeExpiringWithinSevenDays:1};
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path==='/api/v1/auth/web/session')return route.fulfill({json:{
        session_id:'cutoff-fixture',user_id:'fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false,
      }});
      if(path!=='/api/v1/platform/admin/subscription-status')return route.fulfill({status:403,json:{}});
      methods.push(req.method());
      if(methods.length===1)return route.fulfill({json:base});
      if(methods.length===2)return route.fulfill({json:{...base,asOf:'2030-03-29T00:01:03Z',activeExpiringWithinSevenDays:0}});
      if(methods.length===3)return route.fulfill({json:{...base,active:0,activeExpiringWithinSevenDays:0}});
      return route.fulfill({status:503,json:{}});
    });
    await page.goto('/platform-admin');
    await page.addStyleTag({content:`html{font-size:${textSize}%!important}`});
    const card=page.getByRole('region',{name:'Subscription status'});
    const cutoff=card.getByText(/Includes active periods ending/);
    const show=card.getByRole('button',{name:'Show subscription status'});
    await expect(cutoff).toHaveCount(0);
    expect(methods).toEqual([]);
    await show.press('Enter');
    await expect(cutoff).toContainText(/4 Apr 2030, 11:59:12\s*pm UTC, inclusive/i);
    await expect(card.getByText('Expiring in the next 7 days: 1 of 3 active subscriptions.')).toBeVisible();
    const refresh=card.getByRole('button',{name:'Refresh subscription status'});
    await expect(refresh).toBeFocused();
    await cutoff.scrollIntoViewIfNeeded();
    const [cutRect,cardRect]=await Promise.all([cutoff.boundingBox(),card.boundingBox()]);
    expect(cutRect.x).toBeGreaterThanOrEqual(cardRect.x);
    expect(cutRect.x+cutRect.width).toBeLessThanOrEqual(cardRect.x+cardRect.width);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await cutoff.screenshot({path:info.outputPath('synthetic-renewal-cutoff.png'),animations:'disabled'});
    await refresh.press('Enter');
    await expect(cutoff).toContainText(/5 Apr 2030, 12:01:03\s*am UTC, inclusive/i);
    await expect(card.getByText('Expiring in the next 7 days: 0 of 3 active subscriptions.')).toBeVisible();
    await refresh.press('Enter');
    await expect(card.getByText('No active subscriptions to check for expiry.')).toBeVisible();
    await expect(cutoff).toHaveCount(0);
    await refresh.press('Enter');
    await expect(card.getByRole('alert')).toContainText('couldn’t be verified');
    await expect(cutoff).toHaveCount(0);
    expect(methods).toEqual(['GET','GET','GET','GET']);
  });
}
