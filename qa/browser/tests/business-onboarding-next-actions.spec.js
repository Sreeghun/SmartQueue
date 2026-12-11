import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,175],[390,175],[1280,150]])test(`guided onboarding discloses real next steps without submitting anything at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:980});
  await page.emulateMedia({reducedMotion:'reduce'});
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    return route.fulfill({json:[]});
  });
  await page.goto('/business');
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const guide=page.getByRole('region',{name:'Business onboarding checklist'});
  const steps=guide.getByRole('navigation',{name:'Business onboarding steps'});
  const prepare=guide.locator('summary',{hasText:'What to prepare'});
  const checkout=page.getByRole('button',{name:'Checkout unavailable'});
  await expect(checkout).toBeDisabled();
  const whatNow=guide.getByRole('region',{name:'What you can do today'});
  await expect(whatNow.getByText('Starting an application?',{exact:true})).toBeVisible();
  await expect(whatNow.getByText(/won’t start a subscription or open the workspace/)).toBeVisible();
  await expect(whatNow.getByText('Already applied?',{exact:true})).toBeVisible();
  await expect(whatNow.getByText(/same account to check your application.*don’t apply again/)).toBeVisible();
  await expect(whatNow.getByText(/Verification and checkout aren’t live here/)).toBeVisible();
  await expect(whatNow.getByRole('link')).toHaveCount(1);
  await expect(guide.getByRole('heading',{name:'Business details',exact:true})).toHaveAccessibleDescription('Step 1 of 6 · Preview only');
  await prepare.focus();
  expect((await prepare.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Enter');
  await expect(guide.getByText(/short business identifier/)).toBeVisible();
  const payment=steps.getByRole('button',{name:'Payment setup'});
  await payment.focus();
  await page.keyboard.press('Enter');
  await expect(guide.getByRole('heading',{name:'Payment setup',exact:true})).toBeFocused();
  await expect(whatNow).toBeHidden();
  await expect(guide.getByRole('heading',{name:'Payment setup',exact:true})).toHaveAccessibleDescription('Step 5 of 6 · Preview only');
  await expect(guide.getByText(/does not connect a payment provider/)).not.toBeVisible();
  await page.keyboard.press('Tab');
  await expect(prepare).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(guide.getByText(/₹999 monthly WINTERFELL platform subscription/)).toBeVisible();
  await expect(guide.getByRole('textbox')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

  const next=guide.getByRole('button',{name:'Next step'});
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(guide.getByRole('heading',{name:'Review and publish',exact:true})).toBeFocused();
  await guide.getByRole('button',{name:'Previous step'}).press('Enter');
  await expect(guide.getByRole('heading',{name:'Payment setup',exact:true})).toBeFocused();
  await expect(guide.getByText(/does not connect a payment provider/)).toBeVisible();
  if(width===390)await guide.locator('summary',{hasText:'What to prepare'}).locator('..').screenshot({
    path:info.outputPath('business-guidance-keeps-place.png'),animations:'disabled',
  });
  await guide.getByRole('button',{name:'Next step'}).press('Enter');
  await expect(guide.getByRole('heading',{name:'Review and publish',exact:true})).toBeFocused();
  await guide.getByRole('button',{name:'Restart preview'}).press('Enter');
  await expect(guide.getByRole('heading',{name:'Business details',exact:true})).toBeFocused();
  await expect(guide.getByText(/short business identifier/)).toBeHidden();
  await steps.getByRole('button',{name:'Review and publish'}).press('Enter');
  await expect(guide.getByRole('heading',{name:'Review and publish',exact:true})).toBeFocused();
  await expect(guide.getByText(/does not grant workspace access/)).not.toBeVisible();
  await page.keyboard.press('Tab');
  await expect(prepare).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(guide.getByText(/Submitting the application does not grant workspace access/)).toBeVisible();
  await expect(whatNow.getByText(/don’t apply again/)).toBeVisible();
  await expect(whatNow.getByText(/Don’t send money to activate access/)).toBeVisible();
  const account=whatNow.getByRole('link',{name:'Open business application in Account'});
  await expect(account).toHaveAttribute('href','/account#business-application');
  const remaining=guide.getByRole('region',{name:'Before you apply'}).getByRole('button');
  for(const item of await remaining.all()){
    await page.keyboard.press('Tab');
    await expect(item).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(account).toBeFocused();
  await account.scrollIntoViewIfNeeded();
  const hit=await account.evaluate(el=>{
    const r=el.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&el.contains(target);
  });
  expect(hit).toBe(true);
  if(width===390)await whatNow.screenshot({path:info.outputPath('business-safe-next-steps.png'),animations:'disabled'});
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/account#business-application$/);
  await expect(page.getByRole('heading',{name:'Sign in to manage your business application'})).toBeFocused();
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`review identifies unopened setup guidance at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:920});
  await page.emulateMedia({reducedMotion:'reduce'});
  const mutations=[];
  await page.route('**/api/v1/**',route=>{
    if(route.request().method()!=='GET')mutations.push(route.request().method());
    return route.fulfill({status:401,json:{}});
  });
  await page.goto('/business');
  await page.addStyleTag({content:'html{font-size:175% !important;}'});
  const guide=page.getByRole('region',{name:'Business onboarding checklist'});
  const nav=guide.getByRole('navigation',{name:'Business onboarding steps'});
  const final=nav.getByRole('button',{name:'Review and publish'});
  const progress=guide.getByRole('region',{name:'Before you apply'});
  await final.press('Enter');
  await expect(progress.getByText(/1 of 5 preparation steps opened/)).toBeVisible();
  await expect(progress.getByText(/does not complete an application/)).toBeVisible();
  await expect(progress.getByRole('button')).toHaveCount(4);
  if(width===390)await progress.screenshot({path:info.outputPath('winterfell-preparation-review.png'),animations:'disabled'});
  const branch=progress.getByRole('button',{name:'Review Branch and hours'});
  expect((await branch.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await branch.press('Enter');
  await expect(guide.getByRole('heading',{name:'Branch and hours',exact:true})).toBeFocused();
  await final.press('Enter');
  await expect(progress.getByText(/2 of 5 preparation steps opened/)).toBeVisible();
  await expect(branch).toHaveCount(0);
  for(const step of ['Services and prices','Staff and capacity','Payment setup'])
    await nav.getByRole('button',{name:step}).press('Enter');
  await final.press('Enter');
  await expect(progress.getByText(/5 of 5 preparation steps opened/)).toBeVisible();
  await expect(progress.getByRole('button')).toHaveCount(0);
  await expect(guide.getByText(/The business is not verified or published/)).toBeVisible();
  await guide.getByRole('button',{name:'Restart preview'}).press('Enter');
  await final.press('Enter');
  await expect(progress.getByText(/1 of 5 preparation steps opened/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(mutations).toEqual([]);
});
