import { expect,test } from '@playwright/test';

for (const width of [320,390,1280]) test(`a kiosk status recheck preserves keyboard context at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:850});
  await page.emulateMedia({reducedMotion:'reduce'});
  const grant='g'.repeat(43);
  let release;
  let reads=0;
  const writes=[];
  const waiting=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/kiosk**',async route=>{
    if(route.request().method()!=='GET'){
      writes.push(route.request().method()); return route.fulfill({status:500});
    }
    ++reads;
    if(reads===2)await waiting;
    return route.fulfill(reads===1?{status:503,json:{}}:{json:{accepting_walk_ins:reads>2}});
  });
  await page.goto('/kiosk#'+grant);
  await page.addStyleTag({content:'html{font-size:150% !important}'});
  const recheck=page.getByRole('button',{name:'Check again'});
  const issue=page.getByRole('button',{name:'Get a walk-in ticket'});
  await expect(recheck).toBeEnabled();
  await recheck.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Connecting to reception.')).toBeVisible();
  await expect(recheck).toBeFocused();
  await expect(recheck).toBeDisabled();
  await expect.poll(()=>reads).toBe(2);
  await page.keyboard.press('Enter');
  expect(reads).toBe(2);
  if(width===320)await page.locator('.wf-kiosk-card').screenshot({path:info.outputPath('kiosk-checking-connection.png'),animations:'disabled'});
  release();
  await expect(page.getByText(/not accepting walk-ins/)).toBeVisible();
  await expect(recheck).toBeFocused();
  await expect(recheck).toBeEnabled();
  const language=page.getByRole('button',{name:'English'});
  let pendingReady;
  await page.route('**/api/v1/kiosk',async route=>{
    ++reads;
    await new Promise(resolve=>{pendingReady=resolve;});
    await route.fulfill({json:{accepting_walk_ins:true}});
  },{times:1});
  await page.keyboard.press('Enter');
  await expect.poll(()=>Boolean(pendingReady)).toBe(true);
  if(width===390)await language.focus();
  pendingReady();
  await expect(issue).toBeEnabled();
  await expect(width===390?language:issue).toBeFocused();
  expect(reads).toBe(3);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
