import {expect,test} from '@playwright/test';

const session={session_id:'trend-fixture-only',user_id:'synthetic-operator',expires_at:'2099-01-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
const overview={registeredBusinesses:16,verification:{verified:2,pending:1,rejected:2,notSubmitted:11},subscriptions:null,
  registrationTrend:[{day:'2030-03-31',count:3},{day:'2030-03-25',count:5},{day:'2030-03-24',count:7},{day:'2030-03-01',count:1}]};

for(const width of [320,390,1280])test(`registration chart filters UTC calendar days without loading other metrics at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:950});
  await page.emulateMedia({reducedMotion:'reduce'});
  const overviewReads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=='GET')writes.push(path);
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:session});
    if(path==='/api/v1/platform/admin/overview'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      overviewReads.push(path);
      return route.fulfill({json:overview});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  await page.addStyleTag({content:`html{font-size:${width<400?150:100}% !important;}`});
  const chart=page.getByRole('region',{name:'Registration trend'});
  const week=chart.getByRole('button',{name:'Last 7 days',exact:true});
  const month=chart.getByRole('button',{name:'Last 30 days',exact:true});
  const quarter=chart.getByRole('button',{name:'Last 90 days',exact:true});
  await expect(quarter).toHaveAttribute('aria-pressed','true');
  await expect(chart.getByText('16 registrations across 4 reported days.')).toBeVisible();
  await week.focus();
  await week.press('Enter');
  await expect(week).toBeFocused();
  await expect(week).toHaveAttribute('aria-pressed','true');
  await expect(chart.getByText('8 registrations across 2 reported days.')).toBeVisible();
  const breakdown=page.getByRole('region',{name:'Verification breakdown'});
  await expect(breakdown.getByText('Not submitted')).toBeVisible();
  await expect(breakdown.getByText('11',{exact:true})).toBeVisible();
  await chart.getByText('View daily registration counts').click();
  await expect(chart.locator('time[datetime="2030-03-25"]')).toBeVisible();
  await expect(chart.locator('time[datetime="2030-03-24"]')).toHaveCount(0);
  await month.click();
  await expect(chart.getByText('15 registrations across 3 reported days.')).toBeVisible();
  expect(overviewReads).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for(const button of [week,month,quarter]) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('button',{name:'Refresh overview'}).click();
  await expect(month).toHaveAttribute('aria-pressed','true');
  await expect(chart.getByText('15 registrations across 3 reported days.')).toBeVisible();
  expect(overviewReads).toHaveLength(2);
  if(width===390){
    await page.addStyleTag({content:'body::before{content:"Synthetic registrations only";display:block;background:#140f1b;color:white;padding:.4rem 4vw}'});
    await chart.screenshot({path:info.outputPath('registration-period-demo.png'),animations:'disabled'});
  }
});
