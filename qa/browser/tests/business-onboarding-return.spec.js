import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,175],[390,175],[1280,150]])test(`preview returns to the current step without resetting guidance at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:780});
  await page.emulateMedia({reducedMotion:'reduce'});
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    if(route.request().method()!=='GET')writes.push(route.request().method());
    return route.fulfill({status:401,json:{}});
  });
  await page.goto('/business');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const guide=page.getByRole('region',{name:'Business onboarding checklist'});
  const nav=guide.getByRole('navigation',{name:'Business onboarding steps'});
  const payment=nav.getByRole('button',{name:'Payment setup',exact:true});
  const branch=nav.getByRole('button',{name:'Branch and hours',exact:true});
  await payment.press('Enter');
  await expect(guide.getByRole('heading',{name:'Payment setup',exact:true})).toBeFocused();
  await guide.locator('summary',{hasText:'What to prepare'}).press('Enter');
  await expect(guide.getByText(/does not connect a payment provider/)).toBeVisible();
  const back=guide.getByRole('button',{name:'Back to step list',exact:true});
  await back.scrollIntoViewIfNeeded();
  const fits=await back.evaluate(element=>{
    const r=element.getBoundingClientRect();
    return r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  expect(fits).toBe(true);
  if(width===390)await back.locator('..').screenshot({path:info.outputPath('synthetic-onboarding-return.png'),animations:'disabled'});
  const before=page.url();
  await back.press('Enter');
  await expect(payment).toBeFocused();
  await expect(payment).toHaveAttribute('aria-current','step');
  await expect(guide.getByText(/does not connect a payment provider/)).toBeVisible();
  expect(await payment.evaluate(element=>{
    const r=element.getBoundingClientRect();
    return r.top>=0&&r.bottom<=innerHeight&&element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
  await branch.press('Enter');
  await expect(guide.getByRole('heading',{name:'Branch and hours',exact:true})).toBeFocused();
  await payment.press('Enter');
  await expect(guide.getByText(/does not connect a payment provider/)).toBeVisible();
  await expect(guide.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Checkout unavailable'})).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(page.url()).toBe(before);
  expect(writes).toEqual([]);
});
