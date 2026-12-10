import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`kiosk keyboard focus is safe during issuance and ticket reset at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:840});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install({time:new Date('2030-01-07T12:00:00Z')});
  const grant='g'.repeat(43),reference='r'.repeat(43);
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const keys=[];
  let reads=0;
  await page.route('**/api/v1/kiosk**',async route=>{
    const req=route.request();
    expect(req.headers().authorization).toBe('Kiosk '+grant);
    expect(req.headers().cookie).toBeUndefined();
    expect(req.headers().referer).toBeUndefined();
    if(req.method()==='GET'){
      reads++;
      return route.fulfill({json:{accepting_walk_ins:true}});
    }
    expect(req.method()).toBe('POST');
    keys.push(req.headers()['idempotency-key']);
    await pending;
    return route.fulfill({status:201,json:{token_number:51,business_date:'2030-01-07',reference}});
  });
  await page.goto('/kiosk#'+grant);
  await page.addStyleTag({content:'html{font-size:150% !important;}'});
  const heading=page.getByRole('heading',{name:'Walk-in check-in'});
  const get=page.getByRole('button',{name:'Get a walk-in ticket'});
  const next=page.getByRole('button',{name:'Done · next visitor'});
  const ticketLink=page.getByRole('link',{name:'Open ticket status'});
  await expect(get).toBeEnabled();
  await get.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Checking you in.')).toBeVisible();
  await expect(get).toBeFocused();
  await expect(get).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect.poll(()=>keys.length).toBe(1);
  release();
  await expect(page.getByText('WF-0051',{exact:true})).toBeVisible();
  await expect(next).toBeFocused();
  await expect(ticketLink).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(grant);
  await expect(page.getByRole('main')).not.toContainText(reference);
  expect((await next.boundingBox()).height).toBeGreaterThanOrEqual(44);
  if(width===320)await page.locator('.wf-kiosk-card').screenshot({path:info.outputPath('kiosk-ticket-keyboard-focus.png'),animations:'disabled'});
  if(width===320){
    await ticketLink.focus();
    await page.clock.fastForward(31_000);
  }else{
    await page.keyboard.press('Enter');
  }
  await expect(get).toBeEnabled();
  await expect(heading).toBeFocused();
  await expect(ticketLink).toHaveCount(0);
  await expect(page.getByText('WF-0051',{exact:true})).toHaveCount(0);
  expect(reads).toBe(2);
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^[a-z0-9-]{36}$/i);
});
