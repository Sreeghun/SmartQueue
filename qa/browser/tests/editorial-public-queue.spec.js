import {expect,test} from '@playwright/test';

test('public queue screens keep the design legible and avoid motion when requested',async({page},info)=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  const key='p'.repeat(43);
  await page.route('**/api/v1/kiosk**',route=>route.fulfill({json:{accepting_walk_ins:true}}));
  await page.route('**/api/v1/ticket-status',route=>route.fulfill({json:{token_number:42,business_date:'2026-12-10',status:'waiting'}}));
  await page.route('**/api/v1/waiting-room',route=>route.fulfill({json:{tokens:[{token_number:42,counter:'Counter 1',state:'Called'}]}}));
  for(const [route,card] of [['kiosk','.wf-kiosk-card'],['ticket-status','.wf-ticket-status-card'],['waiting-room','.wf-display-ticket']]){
    await page.goto('/'+route+'#'+key);
    const heading=page.getByRole('heading',{level:1});
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS('font-family',/Georgia/);
    await expect(page.locator(card)).toHaveCSS('animation-name','none');
    await expect(page.locator(card)).toBeVisible();
    if(route==='kiosk'){
      const cta=page.getByRole('button',{name:'Get a walk-in ticket'});
      await expect(cta).toBeEnabled();
      expect((await cta.boundingBox()).height).toBeGreaterThanOrEqual(52);
    } else {
      await expect(page.getByText('WF-0042',{exact:true})).toBeVisible();
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if(route==='waiting-room') await page.setViewportSize({width:1360,height:760});
    await page.screenshot({path:info.outputPath('winterfell-'+route+'.png'),animations:'disabled'});
  }
});

test('production uses the editorial fallback without exposing test reviewer screens',async({page})=>{
  await page.setViewportSize({width:320,height:740});
  for(const route of ['/nowhere-winterfell','/platform-verification','/platform-professional-verification','/platform-rating-moderation']){
    const response=await page.goto(route);
    expect(response.status()).toBe(404);
    const heading=page.getByRole('heading',{name:'Page not found'});
    await expect(heading).toHaveCSS('font-family',/Georgia/);
    await expect(page.getByRole('link',{name:'Return to customer view'})).toHaveAttribute('href','/book');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
