import {expect,test} from '@playwright/test';

for(const [width,language,button,waiting,called,retry,name] of [
  [320,'hi','हिन्दी','प्रतीक्षा में','नंबर पुकारा गया','फिर से जाँचें','आपका वॉक-इन टिकट'],
  [390,'te','తెలుగు','వేచి ఉంది','పిలిచారు','మళ్లీ తనిఖీ చేయండి','మీ వాక్-ఇన్ టికెట్'],
])test(`localized ticket live announcements exclude identity and controls at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  const reference='L'.repeat(43),date='2030-01-07';
  const states=['waiting','called',null,'called'];
  let reads=0;
  await page.route('**/api/v1/ticket-status',route=>{
    const req=route.request();
    expect(req.method()).toBe('GET');
    expect(req.headers().authorization).toBe('Ticket '+reference);
    const status=states[reads++];
    return status?route.fulfill({json:{token_number:54,business_date:date,status}})
      :route.fulfill({status:503,json:{}});
  });
  try{
    await page.goto('/ticket-status#'+reference);
    await page.addStyleTag({content:'html{font-size:175%!important}'});
    const languageButton=page.getByRole('button',{name:button});
    await expect(page.getByText('Waiting',{exact:true})).toBeVisible();
    await languageButton.press('Enter');
    await expect(languageButton).toBeFocused();
    await expect(page.getByRole('main')).toHaveAttribute('lang',language);
    const card=page.getByRole('region',{name}),announcement=card.getByRole('status');
    await expect(announcement.getByText(waiting,{exact:true})).toBeVisible();
    await expect(announcement).toHaveAttribute('aria-atomic','true');
    await expect(card).not.toHaveAttribute('aria-live',/./);
    await expect(announcement).not.toContainText('WF-0054');
    await expect(announcement).not.toContainText(date);
    await expect(card.getByText('WF-0054',{exact:true})).toBeVisible();
    await expect(card.locator('time')).toHaveAttribute('datetime',date);
    expect(reads).toBe(1);
    await page.clock.fastForward(5_100);
    await expect(announcement.getByText(called,{exact:true})).toBeVisible();
    await expect(announcement).not.toContainText('WF-0054');
    await expect(languageButton).toBeFocused();
    await page.clock.fastForward(5_100);
    const retryButton=card.getByRole('button',{name:retry});
    await expect(retryButton).toBeVisible();
    await expect(announcement.getByRole('button')).toHaveCount(0);
    await expect(card.getByText('WF-0054',{exact:true})).toHaveCount(0);
    await retryButton.press('Enter');
    await expect(page.getByRole('heading',{level:1})).toBeFocused();
    await expect(announcement.getByText(called,{exact:true})).toBeVisible();
    await expect(card.getByText('WF-0054',{exact:true})).toBeVisible();
    expect(reads).toBe(4);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }finally{await page.unrouteAll({behavior:'wait'});}
});
