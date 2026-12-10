import {expect,test} from '@playwright/test';

for(const width of [320,390,1280])test(`business subscription preview separates booking and disabled checkout at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:880});
  await page.emulateMedia({reducedMotion:'reduce'});
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const navigation=page.getByRole('navigation',{name:'Primary'});
  const businessLink=navigation.getByRole('link',{name:'For businesses',exact:true});
  await expect(businessLink).toHaveAttribute('href','/business');
  await expect(navigation.getByRole('link',{name:'Business workspace'})).toHaveCount(0);
  await businessLink.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/business$/);
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const main=page.getByRole('main'),plan=main.getByRole('region',{name:'Business subscription'});
  await expect(main.getByRole('heading',{level:1})).toHaveText('A calmer way to run your appointments.');
  await expect(plan.getByText(/₹999 per month/)).toBeVisible();
  await expect(plan.getByText(/Three-day grace period/)).toBeVisible();
  await expect(plan.getByText(/How customers pay your business is separate/)).toBeVisible();
  await expect(plan.getByRole('button',{name:'Checkout unavailable'})).toBeDisabled();
  await expect(plan.getByText(/Payments aren’t live/)).toBeVisible();
  await expect(page.getByRole('link',{name:'Customer booking',exact:true})).toHaveAttribute('href','/book');
  await expect(page.getByRole('link',{name:'Business workspace'})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const setup=main.getByRole('link',{name:'Review setup checklist'});
  await setup.focus();
  const measured=await setup.evaluate(el=>{
    const {x,y,width,height}=el.getBoundingClientRect();
    return {inside:x>=0&&x+width<=innerWidth,hit:el.contains(document.elementFromPoint(x+width/2,y+height/2)),height};
  });
  expect(measured).toMatchObject({inside:true,hit:true});
  expect(measured.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/business#setup-checklist$/);
  await expect(main.getByRole('heading',{name:'Prepare for registration'})).toBeVisible();
  if(width===390){
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:info.outputPath('business-subscription-preview-mobile.png'),animations:'disabled'});
  }
  expect(writes).toEqual([]);
});

test('public Business onboarding explains payment setup without collecting or sending details',async({page},info)=>{
  await page.setViewportSize({width:390,height:880});
  const writes=[];
  await page.route('**/api/v1/**',route=>{
    const request=route.request();
    if(request.method()!=='GET') writes.push(request.method());
    return route.fulfill({status:401,json:{}});
  });
  await page.goto('/business');
  await page.getByRole('button',{name:'Skip intro'}).click();
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const steps=page.getByRole('navigation',{name:'Business onboarding steps'});
  const first=steps.getByRole('button',{name:'Business details'});
  await expect(first).toHaveAttribute('aria-current','step');
  const payment=steps.getByRole('button',{name:'Payment setup'});
  const rows=await steps.getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().top));
  expect(new Set(rows).size).toBe(6);
  await payment.focus();
  await page.keyboard.press('Enter');
  const heading=page.getByRole('heading',{name:'Payment setup',exact:true});
  await expect(heading).toBeFocused();
  await expect(payment).toHaveAttribute('aria-current','step');
  await expect(page.getByText('Your business’s payment QR or UPI ID',{exact:true})).toBeVisible();
  await expect(page.getByText(/Bank details.*private by default/)).toBeVisible();
  await expect(page.getByText(/separate from paying for the ₹999 WINTERFELL subscription/)).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  const next=page.getByRole('button',{name:'Next step'});
  await next.scrollIntoViewIfNeeded();
  const geometry=await next.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return {inside:r.x>=0&&r.right<=innerWidth,height:r.height,hit:el.contains(hit)};
  });
  expect(geometry).toEqual(expect.objectContaining({inside:true,hit:true}));
  expect(geometry.height).toBeGreaterThanOrEqual(44);
  await heading.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
  await page.screenshot({path:info.outputPath('payment-setup-preview.png'),animations:'disabled'});
  await next.click();
  await expect(page.getByRole('heading',{name:'Review and publish',exact:true})).toBeFocused();
  await expect(page.getByText(/business is not verified or published/)).toBeVisible();
  expect(writes).toEqual([]);
});
