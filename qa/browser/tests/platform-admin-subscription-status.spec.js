import {expect,test} from '@playwright/test';

const path='/api/v1/platform/admin/subscription-status';
const payload={asOf:'2030-02-12T11:30:45.123456+00:00',active:4,grace:0,expired:8,noPaidPeriod:2,activeExpiringWithinSevenDays:2};
async function setup(page,replies){
  let count=0;
  const methods=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/api/v1/auth/web/session')return route.fulfill({json:{session_id:'subscription-fixture',user_id:'fixture',expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false}});
    if(url.pathname===path){
      count++;
      methods.push(req.method());
      expect(req.headers()['x-winterfell-session']).toBe('subscription-fixture');
      expect(req.headers()['x-tenant-id']).toBeUndefined();
      expect(url.search).toBe('');
      return route.fulfill(await (replies[count-1]??{json:payload}));
    }
    return route.fulfill({status:403,json:{}});
  });
  await page.goto('/platform-admin');
  return {card:page.getByRole('region',{name:'Subscription status'}),methods};
}
for(const width of [320,390,1280])test(`manual subscription status is independent, accurate and fits at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  const {card,methods}=await setup(page,[{json:{...payload,privateField:'Do not show'}},{status:403,json:{}}]);
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  const show=card.getByRole('button',{name:'Show subscription status'});
  await show.focus();
  expect(methods).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(card.locator('time')).toHaveAttribute('datetime',payload.asOf);
  await expect(card.getByText('Expiring in the next 7 days: 2 of 4 active subscriptions.')).toBeVisible();
  await expect(card.locator('dd')).toHaveText(['4','0','8','2']);
  await expect(card.getByRole('heading',{name:'Renewal workload'})).toBeVisible();
  await expect(card.getByText('Already in grace: 0.')).toBeVisible();
  await expect(card.getByText('This snapshot does not show whether renewal reminders were sent.')).toBeVisible();
  await expect(card.getByText('28.6% active or in grace')).toBeVisible();
  await expect(card.getByText('4 of 14 businesses tracked in the test ledger at the time above.')).toBeVisible();
  const refresh=card.getByRole('button',{name:'Refresh subscription status'});
  await expect(refresh).toBeFocused();
  await expect(card.getByText('Do not show')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const panelBox=await card.boundingBox();
  const workloadBox=await card.getByRole('heading',{name:'Renewal workload'}).boundingBox();
  expect(workloadBox.x+workloadBox.width).toBeLessThanOrEqual(panelBox.x+panelBox.width);
  expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
  if(width===390){
    await page.addStyleTag({content:'body::before{content:"Synthetic fixture — no live business data";display:block;color:white;background:#201829;padding:.5rem 4vw}'});
    await card.screenshot({path:info.outputPath('subscription-status-fixture.png'),animations:'disabled'});
  }
  await refresh.click();
  await expect(card.getByRole('alert')).toHaveText('This account cannot view subscription status.');
  await expect(card.locator('dd')).toHaveCount(0);
  await expect(card.getByText('28.6% active or in grace')).toHaveCount(0);
  await expect(card.getByRole('heading',{name:'Renewal workload'})).toHaveCount(0);
  expect(methods).toEqual(['GET','GET']);
});
test('malformed and failing reports show no numbers, retries can recover and hidden summaries clear',async({page})=>{
  const {card,methods}=await setup(page,[
    {json:{...payload,asOf:'2030-02-31T10:30:00Z'}},
    {json:{...payload,noPaidPeriod:-1}},
    {json:{...payload,activeExpiringWithinSevenDays:5}},
    {status:503,json:{}},{status:404,json:{}},
  ]);
  await card.getByRole('button',{name:'Show subscription status'}).click();
  const refresh=card.getByRole('button',{name:'Refresh subscription status'});
  for(let i=1;i<=5;i++){
    await expect(card.getByRole('alert')).toContainText(i===5?'isn’t available':'couldn’t be verified');
    await expect(card.locator('dd')).toHaveCount(0);
    expect(methods).toHaveLength(i);
    await refresh.click();
  }
  await expect(card.locator('dd')).toHaveText(['4','0','8','2']);
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(card.locator('dd')).toHaveCount(0);
  await expect(card.getByRole('button',{name:'Show subscription status'})).toBeVisible();
  expect(methods).toEqual(Array(6).fill('GET'));
});
test('unauthenticated subscription response expires the current workspace session',async({page})=>{
  const {card}=await setup(page,[{status:401,json:{}}]);
  await card.getByRole('button',{name:'Show subscription status'}).click();
  await expect(page.getByRole('heading',{name:'Sign in required'})).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('subscription composition includes grace and distinguishes measured zero from an empty ledger',async({page})=>{
  const {card,methods}=await setup(page,[
    {json:{...payload,active:3,grace:1,expired:2,noPaidPeriod:4,activeExpiringWithinSevenDays:1}},
    {json:{...payload,active:0,grace:0,activeExpiringWithinSevenDays:0}},
    {json:{...payload,active:0,grace:0,expired:0,noPaidPeriod:0,activeExpiringWithinSevenDays:0}},
  ]);
  await card.getByRole('button',{name:'Show subscription status'}).click();
  const refresh=card.getByRole('button',{name:'Refresh subscription status'});
  await expect(card.getByText('40% active or in grace')).toBeVisible();
  await expect(card.getByText('Expiring in the next 7 days: 1 of 3 active subscriptions.')).toBeVisible();
  await expect(card.getByText('Already in grace: 1.')).toBeVisible();
  await expect(card.getByText('4 of 10 businesses tracked in the test ledger at the time above.')).toBeVisible();
  await refresh.click();
  await expect(card.getByText('0% active or in grace',{exact:true})).toBeVisible();
  await expect(card.getByText('0 of 10 businesses tracked in the test ledger at the time above.')).toBeVisible();
  await expect(card.getByText('No active subscriptions to check for expiry.')).toBeVisible();
  await refresh.click();
  await expect(card.getByText('No businesses are tracked in the test ledger at this snapshot.')).toBeVisible();
  await expect(card.getByText('0% active or in grace',{exact:true})).toHaveCount(0);
  await expect(card.getByRole('heading',{name:'Renewal workload'})).toHaveCount(0);
  expect(methods).toEqual(['GET','GET','GET']);
});

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test(`restored page clears old subscription figures and requires a fresh read at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    const fresh={...payload,asOf:'2030-02-12T11:42:03Z',active:2,activeExpiringWithinSevenDays:0};
    const {card,methods}=await setup(page,[{json:payload},{json:fresh}]);
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const button=card.getByRole('button',{name:'Show subscription status'});
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(card.locator('time')).toHaveAttribute('datetime',payload.asOf);
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
    await expect(card.locator('dd')).toHaveCount(0);
    await expect(card.locator('time')).toHaveCount(0);
    await expect(card.getByRole('heading',{name:'Renewal workload'})).toHaveCount(0);
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await expect(button).toBeFocused();
    expect(methods).toEqual(['GET']);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press('Enter');
    await expect(card.locator('time')).toHaveAttribute('datetime',fresh.asOf);
    await expect(card.locator('dd')).toHaveText(['2','0','8','2']);
    expect(methods).toEqual(['GET','GET']);
  });
}

test('a response suspended with the page cannot replace the post-restore snapshot',async({page})=>{
  let finishStale;
  const stale=new Promise(resolve=>{finishStale=resolve;});
  const fresh={...payload,asOf:'2030-02-12T11:42:03Z',active:3};
  const {card,methods}=await setup(page,[stale,{json:fresh}]);
  const firstRequest=page.waitForRequest(req=>new URL(req.url()).pathname.endsWith(path));
  await card.getByRole('button',{name:'Show subscription status'}).click();
  await firstRequest;
  await expect(card.getByRole('status')).toHaveText('Checking subscription status…');
  await page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  });
  await card.getByRole('button',{name:'Show subscription status'}).click();
  await expect(card.locator('time')).toHaveAttribute('datetime',fresh.asOf);
  finishStale({json:payload});
  await expect(card.locator('dd')).toHaveText(['3','0','8','2']);
  expect(methods).toEqual(['GET','GET']);
});
