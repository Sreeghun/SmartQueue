import {expect,test} from '@playwright/test';

for(const [width,zoom,language,button,held,called,serving,name] of [
  [320,200,'hi','हिन्दी','अभी रुका है','नंबर पुकारा गया','सेवा जारी है','आपका वॉक-इन टिकट'],
  [390,175,'te','తెలుగు','తాత్కాలికంగా నిలిపారు','పిలిచారు','సేవ అందుతోంది','మీ వాక్-ఇన్ టికెట్'],
])test(`the same ticket announces hold, recall and service at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  const reference='L'.repeat(43),date='2030-01-07',states=['called','held','called','serving'];
  let reads=0;
  await page.route('**/api/v1/ticket-status',async route=>{
    const req=route.request(),headers=await req.allHeaders();
    expect(req.method()).toBe('GET');
    expect(headers.authorization).toBe('Ticket '+reference);
    for(const key of ['cookie','x-winterfell-session','x-tenant-id','referer'])expect(headers[key]).toBeUndefined();
    return route.fulfill({json:{token_number:54,business_date:date,status:states[reads++]}});
  });
  try{
    await page.goto('/ticket-status#'+reference);
    await expect(page.getByText('Called',{exact:true})).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+'px');
    const currentLanguage=page.getByRole('button',{name:button});
    await page.clock.fastForward(5100);
    await expect(page.getByText('On hold',{exact:true})).toBeVisible();
    await currentLanguage.press('Enter');
    const main=page.getByRole('main'),card=page.getByRole('region',{name}),status=card.getByRole('status');
    await expect(main).toHaveAttribute('lang',language);
    async function verify(label,readCount){
      await expect(status.getByText(label,{exact:true})).toBeVisible();
      await expect(status).toHaveAttribute('aria-atomic','true');
      await expect(status).not.toContainText('WF-0054');
      await expect(status).not.toContainText(date);
      await expect(card.getByText('WF-0054',{exact:true})).toBeVisible();
      await expect(card.locator('time')).toHaveAttribute('datetime',date);
      await expect(currentLanguage).toBeFocused();
      expect(reads).toBe(readCount);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await verify(held,2);
    await page.clock.fastForward(5100);
    await verify(called,3);
    await page.clock.fastForward(5100);
    await verify(serving,4);
    expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
  }finally{await page.unrouteAll({behavior:'wait'});}
});
