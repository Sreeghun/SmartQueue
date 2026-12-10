import {expect,test} from '@playwright/test';

const session={session_id:'workload-fixture-only',user_id:'synthetic-operator',expires_at:'2099-01-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false};
const overview={registeredBusinesses:6,verification:{verified:2,pending:1,rejected:2,notSubmitted:1},registrationTrend:[],subscriptions:null};
const period={periodStart:'2030-01-01T00:00:00Z',asOf:'2030-01-08T00:00:00+00:00'};
const workload={...period,completedInPeriod:4,medianTurnaroundSeconds:75,pendingAsOfEnd:1,oldestPendingSeconds:7320};
async function setup(page,responses){
  const requests=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path==='/api/v1/auth/web/session')return route.fulfill({json:session});
    requests.push(path);
    if(path==='/api/v1/platform/admin/overview'){
      expect(request.headers()['x-winterfell-session']).toBe(session.session_id);
      return route.fulfill(responses.shift()??{status:503,json:{}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  return {requests,writes,region:page.getByRole('region',{name:'Verification workload'})};
}
const metric=(region,label)=>region.getByText(label,{exact:true}).locator('..').locator('dd');

for(const width of [320,390,1280])test(`workload shows authorized throughput and pending age in UTC at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:990});
  await page.emulateMedia({reducedMotion:'reduce'});
  const {region,requests,writes}=await setup(page,[{json:{...overview,verificationWorkload:workload}}]);
  await page.addStyleTag({content:`html{font-size:${width<400?150:100}% !important;}`});
  await expect(region.getByText(/Reporting period \(UTC\)/)).toBeVisible();
  await expect(region.locator('time').first()).toHaveAttribute('datetime',period.periodStart);
  await expect(region.locator('time').last()).toHaveAttribute('datetime',period.asOf);
  await expect(metric(region,'Completed in period')).toHaveText('4');
  await expect(metric(region,'Median review turnaround')).toHaveText('1 minute, 15 seconds');
  await expect(metric(region,'Pending at period end')).toHaveText('1');
  await expect(metric(region,'Oldest pending review')).toHaveText('2 hours, 2 minutes');
  expect(await region.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(requests).toEqual(['/api/v1/platform/admin/overview']);
  expect(writes).toEqual([]);
  if(width===1280){
    await page.addStyleTag({content:'body::before{content:"Synthetic verification workload — no live business data";display:block;background:#140f1b;color:white;padding:.5rem 4vw}'});
    await page.screenshot({path:info.outputPath('platform-verification-workload-synthetic.png'),animations:'disabled'});
  }
});

test('measured zero is distinct from no samples and absent or incoherent workload',async({page})=>{
  const {region,requests}=await setup(page,[
    {json:{...overview,verificationWorkload:{...period,completedInPeriod:1,medianTurnaroundSeconds:0,pendingAsOfEnd:0,oldestPendingSeconds:null}}},
    {json:{...overview,verificationWorkload:{...period,completedInPeriod:0,medianTurnaroundSeconds:null,pendingAsOfEnd:0,oldestPendingSeconds:null}}},
    {json:{...overview,verificationWorkload:{...workload,periodStart:period.asOf}}},
    {json:{...overview,verificationWorkload:{...workload,medianTurnaroundSeconds:null}}},
    {json:overview},
    {status:403,json:{verificationWorkload:workload}},
  ]);
  await expect(metric(region,'Median review turnaround')).toHaveText('0 seconds');
  await expect(metric(region,'Oldest pending review')).toHaveText('No pending reviews');
  const refresh=page.getByRole('button',{name:'Refresh overview'});
  await refresh.click();
  await expect(metric(region,'Completed in period')).toHaveText('0');
  await expect(metric(region,'Median review turnaround')).toHaveText('No completed reviews');
  for(let index=0;index<3;index++){
    await refresh.click();
    await expect(region.getByText('Verification workload is unavailable.')).toBeVisible();
    await expect(metric(region,'Completed in period')).toHaveCount(0);
    await expect(page.getByText('Registered businesses',{exact:true})).toBeVisible();
  }
  await refresh.click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This account does not have access to platform administration.');
  await expect(region).toHaveCount(0);
  expect(requests).toEqual(Array(6).fill('/api/v1/platform/admin/overview'));
});
