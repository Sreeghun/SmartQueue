import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('admin can distinguish a fresh empty test ledger from an outage at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    const asOf='2030-04-02T12:13:14Z';
    const empty={asOf,active:0,grace:0,expired:0,noPaidPeriod:0,activeExpiringWithinSevenDays:0};
    const active={...empty,active:2,activeExpiringWithinSevenDays:1};
    const expired={...empty,expired:4};
    const requests=[];
    let resolveOutage;
    const pending=new Promise(resolve=>{resolveOutage=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.pathname==='/api/v1/auth/web/session')return route.fulfill({json:{
        session_id:'empty-ledger-fixture',user_id:'billing-admin-fixture',expires_at:'2099-01-01T00:00:00Z',
        can_use_operations:false,can_use_queue:false,
      }});
      if(url.pathname==='/api/v1/platform/admin/subscription-status'){
        expect(req.headers()['x-winterfell-session']).toBe('empty-ledger-fixture');
        expect(req.headers()['x-tenant-id']).toBeUndefined();
        expect(url.search).toBe('');
        requests.push(req.method());
        if(requests.length===2){await pending;return route.fulfill({status:503,json:{}});}
        return route.fulfill({json:requests.length===1?active:requests.length===4?expired:empty});
      }
      expect(req.method()).toBe('GET');
      return route.fulfill({status:403,json:{}});
    });
    await page.goto('/platform-admin');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const card=page.getByRole('region',{name:'Subscription status'});
    await card.getByRole('button',{name:'Show subscription status'}).click();
    await expect(card.getByText('Expiring in the next 7 days: 1 of 2 active subscriptions.')).toBeVisible();
    const refresh=card.getByRole('button',{name:'Refresh subscription status'});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeFocused();
    await expect(card.locator('dd')).toHaveCount(0);
    await expect(card.locator('time')).toHaveCount(0);
    await page.keyboard.press('Enter');
    expect(requests).toEqual(['GET','GET']);
    resolveOutage();
    await expect(card.getByRole('alert')).toHaveText('Subscription status couldn’t be verified. Refresh to try again.');
    await expect(card.getByText('No businesses are tracked in the test ledger at this snapshot.')).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await page.keyboard.press('Enter');
    const emptyNotice=card.getByRole('status');
    await expect(emptyNotice).toContainText('No businesses are tracked in the test ledger at this snapshot.');
    await expect(card.locator('time')).toHaveAttribute('datetime',asOf);
    await expect(card.locator('dd')).toHaveCount(0);
    await expect(card.getByText(/active or in grace|Expiring in the next 7 days/)).toHaveCount(0);
    await expect(refresh).toBeFocused();
    expect(await card.evaluate(panel=>{
      const button=panel.querySelector('button').getBoundingClientRect();
      const box=panel.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth&&panel.scrollWidth<=panel.clientWidth&&
        button.left>=box.left&&button.right<=box.right&&button.height>=44;
    })).toBe(true);
    await card.screenshot({path:info.outputPath('admin-empty-test-ledger.png'),animations:'disabled'});
    await page.keyboard.press('Enter');
    await expect(card.locator('dd')).toHaveText(['0','0','4','0']);
    await expect(card.getByText('0% active or in grace',{exact:true})).toBeVisible();
    await expect(card.getByText('No active subscriptions to check for expiry.')).toBeVisible();
    await expect(emptyNotice).not.toContainText('No businesses are tracked');
    await expect(refresh).toBeFocused();
    expect(requests).toEqual(['GET','GET','GET','GET']);
  });
}
