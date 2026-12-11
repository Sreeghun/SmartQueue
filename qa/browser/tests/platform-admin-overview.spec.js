import {expect,test} from '@playwright/test';

const endpoint='/api/v1/platform/admin/overview';
const identity=id=>({session_id:id,user_id:'synthetic-person',expires_at:'2099-01-01T00:00:00Z',
  can_use_operations:false,can_use_queue:false});
const all={registeredBusinesses:21,verification:{verified:11,pending:5,rejected:2,notSubmitted:3},subscriptions:null,
  registrationTrend:[{day:'2030-01-07',count:3},{day:'2030-01-08',count:6}]};
const zero={registeredBusinesses:0,verification:{verified:0,pending:0,rejected:0,notSubmitted:0},subscriptions:null,registrationTrend:[]};

async function setup(page,identityRef={value:identity('synthetic-admin')},replies=[]){
  const requests=[],writes=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=='GET')writes.push(path);
    if(path==='/api/v1/auth/web/session'){
      return identityRef.value?route.fulfill({json:identityRef.value}):route.fulfill({status:401,json:{}});
    }
    if(path===endpoint){
      const ref=req.headers()['x-winterfell-session'];
      requests.push(ref);
      expect(req.method()).toBe('GET');
      expect(req.headers()['x-winterfell-web']).toBe('1');
      expect(req.headers()['x-tenant-id']).toBeUndefined();
      expect(req.headers().authorization).toBeUndefined();
      expect(url.search).toBe('');
      expect(url.origin).toBe(new URL(page.url()).origin);
      return route.fulfill(await (replies.shift()??{status:503,json:{}})).catch(()=>{});
    }
    return route.fulfill({status:404,json:{}});
  });
  return {requests,writes};
}

for(const width of [320,390,1280])test(`verified admin overview has readable state and protected chart refresh at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:950});
  await page.emulateMedia({reducedMotion:'reduce'});
  let settleUnauthorized;
  const authorization=new Promise(resolve=>{settleUnauthorized=resolve;});
  const {requests,writes}=await setup(page,undefined,[{json:all},authorization,{status:501,json:{}},
    {json:{...all,verification:{...all.verification,pending:-1}}},{json:zero}]);
  await page.goto('/platform-admin');
  await page.addStyleTag({content:`html{font-size:${width<400?150:100}% !important;}`});
  const insights=page.getByRole('region',{name:'Business insights'});
  const refresh=page.getByRole('button',{name:'Refresh overview'});
  await expect(insights.getByText('Registered businesses')).toBeVisible();
  await expect(insights.getByText('21',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('region',{name:'Subscription status'}).getByRole('button',{name:'Show subscription status'})).toBeVisible();
  await expect(insights.getByText('9 registrations across 2 reported days.')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===1280){
    await page.addStyleTag({content:'body::before{content:"Synthetic fixture · no live platform data";display:block;background:#130e1b;color:#f9f4ff;padding:.6rem 4vw}'});
    await page.screenshot({path:info.outputPath('platform-admin-overview-synthetic.png'),animations:'disabled'});
  }
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeDisabled();
  await expect(insights).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect.poll(()=>requests.length).toBe(2);
  settleUnauthorized({status:403,json:{message:'Fixture private denial must not render'}});
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This account does not have access to platform administration.');
  await expect(page.getByText(/Fixture private denial/)).toHaveCount(0);
  await expect(insights).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Platform insights aren’t available in this environment.');
  await expect(insights).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The overview couldn’t be verified. Refresh to try again.');
  await expect(insights).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('status').filter({hasText:'No businesses are registered.'})).toHaveText('No businesses are registered.');
  await expect(insights).toBeVisible();
  await expect(insights.getByText('No registered businesses to break down.')).toBeVisible();
  await expect(refresh).toBeFocused();
  expect(requests).toEqual(Array(5).fill('synthetic-admin'));
  expect(writes).toEqual([]);
});

test('missing or expired identity never exposes platform figures',async({page})=>{
  const session={value:null};
  const {requests,writes}=await setup(page,session,[{status:401,json:{}}]);
  await page.goto('/platform-admin');
  await expect(page.getByRole('heading',{name:'Sign in required'})).toBeVisible();
  expect(requests).toEqual([]);
  session.value=identity('expired-admin');
  await page.reload();
  await expect.poll(()=>requests.length).toBe(1);
  await expect(page.getByRole('heading',{name:'Sign in required'})).toBeVisible();
  await expect(page.getByRole('region',{name:'Business insights'})).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a late overview from a replaced browser session is never rendered',async({page})=>{
  const session={value:identity('old-browser-session')};
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const {requests,writes}=await setup(page,session,[held,{status:403,json:{}}]);
  await page.goto('/platform-admin');
  await expect.poll(()=>requests.length).toBe(1);
  const aborted=page.waitForEvent('requestfailed',{predicate:req=>new URL(req.url()).pathname===endpoint});
  session.value=identity('new-browser-session');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This account does not have access to platform administration.');
  await aborted;
  release({json:all});
  await expect(page.getByRole('region',{name:'Business insights'})).toHaveCount(0);
  expect(requests).toEqual(['old-browser-session','new-browser-session']);
  expect(writes).toEqual([]);
});
