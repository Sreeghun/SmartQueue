import { expect, test } from '@playwright/test';

const branchId = '11111111-1111-4111-8111-111111111111';
const tenant = {id:'equipment-fixture',name:'Sample Studio',role:'manager',timezone:'Asia/Kolkata',status:'active'};
const session = {session_id:'equipment-session',user_id:'equipment-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true};
const branch = {id:branchId,name:'Central Studio',active:true,version:1,timezone:'Asia/Kolkata'};
const room = (i, name) => ({
  id:'33333333-3333-4333-8333-' + String(i).padStart(12,'0'),
  branch_id:branchId,name,kind:'DiagnosticEquipment'.repeat(3),active:true,version:1,
});
const longName = 'ExtendedCalibrationEquipmentIdentifier'.repeat(3);

for (const width of [320,390]) test(`keyboard reaches the final equipment page at ${width}px enlarged`, async ({page}) => {
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  const cursors = [], writes = [];
  let releaseRetry;
  const retry = new Promise(resolve => {releaseRetry = resolve;});
  await page.route('**/api/v1/**', async route => {
    const req = route.request(), url = new URL(req.url());
    const path = url.pathname.replace('/api/v1','');
    if (req.method() !== 'GET') {
      writes.push(path);
      return route.fulfill({status:409,json:{code:'UNEXPECTED_WRITE'}});
    }
    if (path === '/auth/web/session') return route.fulfill({json:session});
    if (path === '/tenants') return route.fulfill({json:{items:[tenant]}});
    if (path === '/services') return route.fulfill({json:{items:[]}});
    if (['/schedule/professionals','/schedule/slots','/schedule/reception-bookings'].includes(path)) return route.fulfill({json:[]});
    if (path === '/branches') return route.fulfill({json:{items:[branch],next_cursor:null}});
    if (path === '/resources') {
      expect(url.searchParams.get('branch_id')).toBe(branchId);
      expect(url.searchParams.get('limit')).toBe('25');
      const cursor = url.searchParams.get('cursor');
      cursors.push(cursor);
      if (!cursor) return route.fulfill({json:{
        items:Array.from({length:25}, (_, i) => room(i + 1, 'Sample equipment ' + (i + 1))),
        next_cursor:'second-page',
      }});
      if (cursors.length === 2) return route.fulfill({status:503,json:{code:'TEST_UNAVAILABLE',message:'Try again.'}});
      await retry;
      return route.fulfill({json:{items:[room(26,longName)],next_cursor:null}});
    }
    return route.fulfill({status:404,json:{code:'NOT_FOUND'}});
  });
  await page.goto('/operations?tab=locations');
  await page.addStyleTag({content:`html {font-size:${width === 320 ? 200 : 175}% !important;}`});
  const panel = page.locator('#locations-inventory');
  await panel.locator('summary').first().click();
  await panel.getByLabel('Branch for resources').selectOption(branchId);
  const more = panel.getByRole('button',{name:'Load more resources'});
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-disabled','true');
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  releaseRetry();

  const heading = panel.getByRole('heading',{name:longName,exact:true});
  const card = panel.getByRole('article',{name:longName,exact:true});
  await expect(card).toBeFocused();
  await expect(more).toHaveCount(0);
  await expect(panel.getByRole('heading',{name:'Sample equipment 25',exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await heading.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return Array.from(range.getClientRects()).every(rect => rect.left >= 0 && rect.right <= innerWidth);
  })).toBe(true);
  await page.keyboard.press('Tab');
  const edit = card.getByText('Edit resource',{exact:true});
  await expect(edit).toBeFocused();
  await page.keyboard.press('Enter');
  const name = card.getByLabel('Resource name');
  await expect(name).toHaveValue(longName);
  const area = await name.boundingBox();
  expect(area.x).toBeGreaterThanOrEqual(0);
  expect(area.x + area.width).toBeLessThanOrEqual(width);
  expect(cursors).toEqual([null,'second-page','second-page']);
  expect(writes).toEqual([]);
});
