import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('overview recheck protects keyboard focus without showing stale figures at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    const session={session_id:'overview-recheck-fixture',user_id:'operator-qa',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:false,can_use_queue:false};
    const overview={registeredBusinesses:7,verification:{verified:3,pending:2,rejected:1,notSubmitted:1},subscriptions:null,
      registrationTrend:[{day:'2030-06-24',count:4},{day:'2030-06-25',count:3}],
      verificationWorkload:{periodStart:'2030-06-24T00:00:00Z',asOf:'2030-06-26T00:00:00Z',
        completedInPeriod:3,medianTurnaroundSeconds:180,pendingAsOfEnd:2,oldestPendingSeconds:300}};
    let release,deny;
    const pending=new Promise(resolve=>{release=resolve;}),revoked=new Promise(resolve=>{deny=resolve;});
    const methods=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      expect(req.method()).toBe('GET');
      if(url.pathname==='/api/v1/auth/web/session')return route.fulfill({json:session});
      if(url.pathname==='/api/v1/platform/admin/overview'){
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        expect(req.headers()['x-tenant-id']).toBeUndefined();
        expect(url.search).toBe('');
        methods.push(req.method());
        if(methods.length===2)await pending;
        if(methods.length===3){await revoked;return route.fulfill({status:403,json:{}});}
        return route.fulfill({json:overview});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto('/platform-admin');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const chart=page.getByRole('region',{name:'Registration trend'});
    const workload=page.getByRole('region',{name:'Verification workload'});
    const week=chart.getByRole('button',{name:'Last 7 days'}),refresh=page.getByRole('button',{name:'Refresh overview'});
    await week.focus();
    await page.keyboard.press('Enter');
    await expect(week).toHaveAttribute('aria-pressed','true');
    await expect(week).toBeFocused();
    await expect(workload).toBeVisible();
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeFocused();
    await expect(chart).toHaveCount(0);
    await expect(workload).toHaveCount(0);
    const account=page.getByRole('link',{name:'Account',exact:true});
    if(width===1280)await account.focus();
    release();
    await expect(week).toHaveAttribute('aria-pressed','true');
    if(width===1280)await expect(account).toBeFocused();else await expect(week).toBeFocused();
    expect(await chart.evaluate(el=>{
      const button=el.querySelector('[aria-pressed="true"]'),r=button.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth&&
        r.left>=0&&r.right<=innerWidth&&r.height>=44&&r.width>=44;
    })).toBe(true);
    await chart.screenshot({path:info.outputPath('admin-overview-focus-restored.png'),animations:'disabled'});
    await week.focus();
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect(refresh).toBeFocused();
    await expect(workload).toHaveCount(0);
    deny();
    await expect(page.getByRole('alert').filter({hasText:'This account does not have access to platform administration.'})).toBeVisible();
    await expect(refresh).toBeFocused();
    await expect(chart).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(week).toHaveAttribute('aria-pressed','true');
    await expect(refresh).toBeFocused();
    expect(methods).toEqual(['GET','GET','GET','GET']);
  });
}
