import {expect,test} from '@playwright/test';

const session={session_id:'trend-fixture-only',user_id:'synthetic-operator',expires_at:'2099-01-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
const overview={registeredBusinesses:16,verification:{verified:2,pending:1,rejected:2,notSubmitted:11},subscriptions:null,
  registrationTrend:[{day:'2030-03-31',count:3},{day:'2030-03-25',count:5},{day:'2030-03-26',count:0},{day:'2030-03-24',count:7},{day:'2030-03-01',count:1}]};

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
  await expect(chart.getByText('16 registrations across 5 reported days.')).toBeVisible();
  await week.focus();
  await week.press('Enter');
  await expect(week).toBeFocused();
  await expect(week).toHaveAttribute('aria-pressed','true');
  await expect(chart.getByText('8 registrations across 3 reported days.')).toBeVisible();
  await expect(chart.getByText('4 days have no reported data. Missing days are not counted as zero.')).toBeVisible();
  const plot=chart.locator('svg');
  const segment=plot.locator('path[stroke="#efd4a4"]');
  await expect(segment).toHaveCount(1);
  const path=(await segment.getAttribute('d')).match(/^M ([\d.]+) [\d.]+ L ([\d.]+) 100$/);
  expect(path).not.toBeNull();
  expect(Number(path[2])-Number(path[1])).toBe(48);
  await expect(plot.locator('circle[cy="100"]')).toHaveCount(1);
  await expect(plot.locator('circle[cx="300"]')).toHaveCount(1);
  await expect(chart.getByText('Not enough daily data to compare two complete 7-day periods.')).toBeVisible();
  const breakdown=page.getByRole('region',{name:'Verification breakdown'});
  await expect(breakdown.getByText('Not submitted')).toBeVisible();
  await expect(breakdown.getByText('11',{exact:true})).toBeVisible();
  await chart.getByText('View daily registration counts').click();
  await expect(chart.locator('time[datetime="2030-03-25"]')).toBeVisible();
  await expect(chart.locator('time[datetime="2030-03-24"]')).toHaveCount(0);
  await month.click();
  await expect(chart.getByText('15 registrations across 4 reported days.')).toBeVisible();
  expect(overviewReads).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for(const button of [week,month,quarter]) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('button',{name:'Refresh overview'}).click();
  await expect(month).toHaveAttribute('aria-pressed','true');
  await expect(chart.getByText('15 registrations across 4 reported days.')).toBeVisible();
  expect(overviewReads).toHaveLength(2);
  if(width===390){
    await page.addStyleTag({content:'body::before{content:"Synthetic registrations only";display:block;background:#140f1b;color:white;padding:.4rem 4vw}'});
    await chart.screenshot({path:info.outputPath('registration-period-demo.png'),animations:'disabled'});
  }
});

for(const width of [320,390,1280])test(`equal full UTC periods exclude latest day and preserve zero at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:950});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>{document.addEventListener('DOMContentLoaded',()=>{
    document.documentElement.style.setProperty('font-size',innerWidth<400?'150%':'100%','important');
  });});
  const days=Array.from({length:15},(_,i)=>({
    day:`2030-03-${String(i+1).padStart(2,'0')}`,
    count:i===14?9:i>=7?1:0,
  }));
  let reads=0;
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:session});
    if(path==='/api/v1/platform/admin/overview'){
      expect(route.request().method()).toBe('GET');
      reads++;
      return route.fulfill({json:{...overview,registrationTrend:days}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  const chart=page.getByRole('region',{name:'Registration trend'});
  await expect(chart.getByText('This overview reports up to 90 days. Choose 7 or 30 days to compare two complete periods when data is available.')).toBeVisible();
  const week=chart.getByRole('button',{name:'Last 7 days',exact:true});
  await week.press('Enter');
  await expect(week).toBeFocused();
  await expect(chart.getByText('7 more registrations than the previous period.')).toBeVisible();
  await expect(chart.getByText('Most recent full period')).toBeVisible();
  await expect(chart.getByText('Previous full period')).toBeVisible();
  await expect(chart.locator('dl').filter({hasText:'Most recent full period'}).locator('dd')).toHaveText(['7','0']);
  expect(reads).toBe(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await chart.screenshot({path:info.outputPath('registration-comparison-synthetic.png'),animations:'disabled'});
});

for(const width of [320,390,1280])test(`one verified period is shown without guessing the missing comparison at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:950});
  await page.emulateMedia({reducedMotion:'reduce'});
  const days=Array.from({length:15},(_,i)=>({
    day:new Date(Date.UTC(2029,11,22+i)).toISOString().slice(0,10),
    count:i===14?9:i>=7?0:1,
  }));
  let missingDay=4;
  let reads=0;
  const methods=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    methods.push(req.method());
    const path=new URL(req.url()).pathname;
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:session});
    if(path==='/api/v1/platform/admin/overview'){
      reads++;
      return route.fulfill({json:{...overview,registrationTrend:days.filter((_,i)=>i!==missingDay)}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  await page.addStyleTag({content:`html{font-size:${width<400?150:100}% !important;}`});
  const chart=page.getByRole('region',{name:'Registration trend'});
  await expect(chart.getByText(/This overview reports up to 90 days/)).toBeVisible();
  const week=chart.getByRole('button',{name:'Last 7 days',exact:true});
  await week.press('Enter');
  await expect(week).toBeFocused();
  const comparison=chart.locator('[aria-atomic=true]');
  await expect(comparison.locator('dd')).toHaveText(['0','Incomplete']);
  await expect(comparison.getByText('29 December 2029 to 4 January 2030',{exact:true})).toBeVisible();
  await expect(comparison.getByText('Not enough daily data to compare two complete 7-day periods.')).toBeVisible();
  await expect(comparison.getByText(/No change in registrations|more registrations|fewer registrations/)).toHaveCount(0);
  expect(reads).toBe(1);
  expect(methods.every(method=>method==='GET')).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await comparison.screenshot({path:info.outputPath('partial-period-synthetic.png'),animations:'disabled'});
  missingDay=10;
  await page.getByRole('button',{name:'Refresh overview',exact:true}).click();
  await expect(week).toHaveAttribute('aria-pressed','true');
  await expect(comparison.locator('dd')).toHaveText(['Incomplete','7']);
  await expect(comparison.getByText('Not enough daily data to compare two complete 7-day periods.')).toBeVisible();
  expect(reads).toBe(2);
  expect(methods.every(method=>method==='GET')).toBe(true);
});

test('complete 30-day registration windows cross the year without counting the latest partial day',async({page})=>{
  await page.setViewportSize({width:390,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  const days=Array.from({length:61},(_,i)=>({
    day:new Date(Date.UTC(2029,11,1+i)).toISOString().slice(0,10),
    count:i===60?999:i>=30?3:1,
  }));
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:session});
    if(path==='/api/v1/platform/admin/overview'){
      reads.push(path);
      return route.fulfill({json:{...overview,registrationTrend:days}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const chart=page.getByRole('region',{name:'Registration trend'});
  const month=chart.getByRole('button',{name:'Last 30 days',exact:true});
  await month.press('Enter');
  await expect(month).toBeFocused();
  await expect(month).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe('24px');
  const comparison=chart.locator('[aria-atomic=true]');
  await expect(comparison.locator('dd')).toHaveText(['90','30']);
  await expect(comparison.getByText('31 December 2029 to 29 January 2030',{exact:true})).toBeVisible();
  await expect(comparison.getByText('1 Dec to 30 December 2029',{exact:true})).toBeVisible();
  await expect(comparison.getByText('60 more registrations than the previous period.')).toBeVisible();
  expect(reads).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
