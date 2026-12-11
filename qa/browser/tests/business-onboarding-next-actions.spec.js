import {expect,test} from '@playwright/test';

for(const width of [320,390,1280])test(`guided onboarding discloses real next steps without submitting anything at ${width}px`,async({page},info)=>{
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
  await page.addStyleTag({content:`html{font-size:${width<400?150:100}% !important;}`});
  const guide=page.getByRole('region',{name:'Business onboarding checklist'});
  const steps=guide.getByRole('navigation',{name:'Business onboarding steps'});
  const prepare=guide.locator('summary',{hasText:'What to prepare'});
  const checkout=page.getByRole('button',{name:'Checkout unavailable'});
  await expect(checkout).toBeDisabled();
  await expect(guide.getByRole('heading',{name:'Business details',exact:true})).toHaveAccessibleDescription('Step 1 of 6 · Preview only');
  await prepare.focus();
  expect((await prepare.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Enter');
  await expect(guide.getByText(/short business identifier/)).toBeVisible();
  const payment=steps.getByRole('button',{name:'Payment setup'});
  await payment.focus();
  await page.keyboard.press('Enter');
  await expect(guide.getByRole('heading',{name:'Payment setup',exact:true})).toBeFocused();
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
  const account=guide.getByRole('link',{name:'Open business application in Account'});
  await expect(account).toHaveAttribute('href','/account#business-application');
  await page.keyboard.press('Tab');
  await expect(account).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/account#business-application$/);
  await expect(page.getByRole('heading',{name:'Sign in to manage your business application'})).toBeFocused();
  expect(writes).toEqual([]);
});
