import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('authorized kiosk cooldown preserves one manual check-in attempt at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install();
    const key='k'.repeat(43),retryKeys=[];
    await page.route('**/api/v1/kiosk**',route=>{
      const req=route.request();
      expect(req.headers().authorization).toBe('Kiosk '+key);
      expect(req.headers().cookie).toBeUndefined();
      if(req.method()==='GET')return route.fulfill({json:{accepting_walk_ins:true}});
      expect(req.method()).toBe('POST');
      expect(req.postData()).toBe('{}');
      retryKeys.push(req.headers()['idempotency-key']);
      if(retryKeys.length===1)return route.fulfill({status:429,headers:{'Retry-After':'30'},
        json:{code:'KIOSK_COOLDOWN',message:'Server-only fixture message'}});
      return route.fulfill({status:201,json:{token_number:73,business_date:'2030-10-10',reference:'r'.repeat(43)}});
    });
    await page.goto('/kiosk#'+key);
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const main=page.getByRole('main'),get=page.getByRole('button',{name:'Get a walk-in ticket'});
    await expect(get).toBeEnabled();
    await get.focus();
    await page.keyboard.down('Enter');
    const retry=page.getByRole('button',{name:'Try again'});
    await expect(retry).toBeDisabled();
    await expect(retry).toBeFocused();
    await expect(main.getByText('Please wait a moment before trying again. No ticket was issued.')).toBeVisible();
    await expect(main).not.toContainText('Server-only fixture message');
    await expect(main).not.toContainText(key);
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await main.evaluate(el=>el.scrollWidth<=el.clientWidth&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await expect(retry).toHaveCSS('animation-name','none');
    await page.locator('.wf-kiosk-card').screenshot({path:info.outputPath('kiosk-cooldown.png'),animations:'disabled'});
    await page.clock.fastForward(31_000);
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await page.keyboard.down('Enter'); // Repeat while the original key is still held.
    await page.keyboard.up('Enter');
    expect(retryKeys).toHaveLength(1);
    await page.keyboard.press('Enter');
    await expect(main.getByText('WF-0073',{exact:true})).toBeVisible();
    expect(retryKeys).toHaveLength(2);
    expect(retryKeys[1]).toBe(retryKeys[0]);
  });
}

test('rotating the kiosk link cancels pending cooldown without issuing a ticket',async({page})=>{
  await page.clock.install();
  const grant='a'.repeat(43),replacement='b'.repeat(43);
  const requests=[];
  await page.route('**/api/v1/kiosk**',route=>{
    const req=route.request();
    const auth=req.headers().authorization;
    requests.push({method:req.method(),auth});
    if(auth==='Kiosk '+replacement)return route.fulfill({status:404,json:{}});
    if(req.method()==='GET')return route.fulfill({json:{accepting_walk_ins:true}});
    return route.fulfill({status:429,headers:{'Retry-After':'30'},json:{code:'KIOSK_COOLDOWN'}});
  });
  await page.goto('/kiosk#'+grant);
  await page.getByRole('button',{name:'Get a walk-in ticket'}).click();
  await expect(page.getByRole('button',{name:'Try again'})).toBeDisabled();
  await page.evaluate(ref=>{window.location.hash=ref},replacement);
  await expect(page.getByText(/This kiosk link is unavailable/)).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.getByRole('button',{name:'Try again'})).toHaveCount(0);
  expect(requests).toEqual([
    {method:'GET',auth:'Kiosk '+grant},{method:'POST',auth:'Kiosk '+grant},{method:'GET',auth:'Kiosk '+replacement},
  ]);
});
