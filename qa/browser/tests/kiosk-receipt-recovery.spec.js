import {expect,test} from '@playwright/test';

for(const [width,textSize] of [[320,200],[390,150]])test(`kiosk rejects incomplete receipts and recovers the same ticket at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2030-01-07T12:00:00Z')});
  const grant='g'.repeat(43),reference='r'.repeat(43),keys=[];
  const receipt={token_number:51,business_date:'2030-01-07',reference};
  const responses=[
    {status:201,json:{token_number:51,business_date:receipt.business_date}},
    {status:201,json:{...receipt,business_date:'2030-02-30'}},
    {status:201,json:{...receipt,reference:'not-a-ticket'}},
    {status:200,json:receipt},
    {status:201,json:receipt},
  ];
  let reads=0;
  await page.route('**/api/v1/kiosk**',route=>{
    const request=route.request();
    expect(request.headers().authorization).toBe('Kiosk '+grant);
    if(request.method()==='GET'){reads++;return route.fulfill({json:{accepting_walk_ins:true}});}
    expect(request.method()).toBe('POST');
    keys.push(request.headers()['idempotency-key']);
    return route.fulfill(responses[keys.length-1]);
  });
  await page.goto('/kiosk#'+grant);
  await page.addStyleTag({content:`html{font-size:${textSize}% !important}`});
  const get=page.getByRole('button',{name:'Get a walk-in ticket'});
  const retry=page.getByRole('button',{name:'Try again'});
  const next=page.getByRole('button',{name:'Done · next visitor'});
  const link=page.getByRole('link',{name:'Open ticket status'});
  await expect(get).toBeEnabled();
  await get.focus();
  await page.keyboard.press('Enter');
  for(let attempts=1;attempts<responses.length;attempts++){
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await expect(page.getByText(/couldn't confirm your ticket/)).toBeVisible();
    await expect(page.getByText('WF-0051',{exact:true})).toHaveCount(0);
    await expect(link).toHaveCount(0);
    await expect(next).toHaveCount(0);
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.clock.fastForward(12000);
    expect(keys).toHaveLength(attempts);
    expect(reads).toBe(1);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByText('WF-0051',{exact:true})).toBeVisible();
  await expect(link).toBeVisible();
  await expect(next).toBeFocused();
  expect(new Set(keys).size).toBe(1);
  expect(keys).toHaveLength(responses.length);
});
