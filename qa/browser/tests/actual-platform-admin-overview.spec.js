import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const port = Number(process.env.SMARTQUEUE_GROUP_API_PORT ?? 8188);
const origin = 'https://winterfell.test';
const path = '/platform/admin/overview';
const businesses = '/platform/admin/businesses';
const web = { Origin: origin, 'X-Winterfell-Web': '1' };

test('local Platform Admin filters and pages actual registrations only for configured accounts', async ({browser, playwright, baseURL}, testInfo) => {
  test.skip(process.env.SMARTQUEUE_ACTUAL_PLATFORM_ADMIN !== '1', 'Requires a fresh opt-in loopback PostgreSQL environment.');
  expect(Number.isInteger(port) && port >= 1024 && port <= 65535).toBeTruthy();
  const base = `http://127.0.0.1:${port}/api/v1`;
  const api = await playwright.request.newContext();
  const contexts = [];
  const adminFixtureEmail = 'platform-overview-qa@example.com';
  async function signIn(identifier, purpose) {
    const login = await playwright.request.newContext();
    try {
      const challenge = await login.post(base + '/auth/' + purpose, {data:{channel:'email', identifier}});
      expect(challenge.status()).toBe(202);
      const {challenge_id} = await challenge.json();
      const verified = await login.post(base + '/auth/web/verify-otp', {
        headers:web, data:{challenge_id, code:'640625'},
      });
      expect(verified.status()).toBe(200);
      const session = await verified.json();
      const cookie = verified.headers()['set-cookie']?.split(';', 1)[0];
      expect(cookie).toMatch(/^__Host-wf_session=/);
      return {cookie, headers:{...web,Cookie:cookie,'X-Winterfell-Session':session.session_id}};
    } finally {
      await login.dispose();
    }
  }
  async function createBusiness(owner, label) {
    const response = await api.post(base + '/tenants', {
      headers:{...owner.headers,'Idempotency-Key':randomUUID()},
      data:{name:label, slug:'admin-qa-' + randomUUID(), category:'salon', timezone:'UTC'},
    });
    expect(response.status()).toBe(201);
    return response.json();
  }
  try {
    const admin = await signIn(adminFixtureEmail, 'login');
    const owner = await signIn('admin-overview-owner+' + randomUUID() + '@example.com', 'register');
    const denied = await api.get(base + path, {headers:owner.headers});
    expect(denied.status()).toBe(403);
    expect((await api.get(base + businesses, {headers:owner.headers})).status()).toBe(403);
    const one = await createBusiness(owner, 'Synthetic Pending Review Business');
    await createBusiness(owner, 'Synthetic Not Submitted Business');
    const submitted = await api.post(base + '/business-verification/request', {
      headers:{...owner.headers,'X-Tenant-ID':one.id},
      data:{attested:true},
    });
    expect(submitted.status()).toBe(200);

    async function loadDashboard(actor) {
      const context = await browser.newContext({baseURL, viewport:{width:390,height:844},
        reducedMotion:'reduce'});
      contexts.push(context);
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const req = route.request();
        const requested = new URL(req.url());
        const localPath = requested.pathname.slice('/api/v1'.length);
        if (![path,businesses,'/auth/web/session'].includes(localPath) || req.method() !== 'GET') {
          return route.fulfill({status:404,json:{}});
        }
        const incoming = await req.allHeaders();
        const headers = {...web,Cookie:actor.cookie};
        if (incoming['x-winterfell-session']) {
          headers['X-Winterfell-Session'] = incoming['x-winterfell-session'];
        }
        const response = await api.get(base + localPath + requested.search, {headers,maxRedirects:0});
        await route.fulfill({status:response.status(),contentType:'application/json',
          headers:{'cache-control':response.headers()['cache-control'] ?? 'no-store'},body:await response.body()});
      });
      const overview = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1' + path);
      await page.goto('/platform-admin');
      return {page,overview:await overview};
    }
    const successful = await loadDashboard(admin);
    expect(successful.overview.status()).toBe(200);
    expect(successful.overview.headers()['cache-control']).toContain('no-store');
    const overview = await successful.overview.json();
    expect(overview.registeredBusinesses).toBe(2);
    expect(overview.verification).toEqual({verified:0,pending:1,rejected:0,notSubmitted:1});
    expect(overview.registrationTrend.reduce((total, row) => total + row.count, 0)).toBe(2);
    expect(overview.subscriptions).toBeNull();
    const workload = overview.verificationWorkload;
    expect(workload).toMatchObject({completedInPeriod:0,medianTurnaroundSeconds:null,pendingAsOfEnd:1,
      oldestPendingSeconds:expect.any(Number),periodStart:expect.any(String),asOf:expect.any(String)});
    expect(workload.oldestPendingSeconds).toBeGreaterThanOrEqual(0);
    expect(Date.parse(workload.asOf)-Date.parse(workload.periodStart)).toBe(90 * 86_400_000);
    await expect(successful.page.getByRole('heading', {name:'Business insights'})).toBeVisible();
    await expect(successful.page.getByRole('button', {name:'Show subscription status'})).toBeVisible();
    const trendPanel = successful.page.getByRole('region', {name:'Registration trend'});
    await expect(trendPanel.getByText('2 registrations across 90 reported days.')).toBeVisible();
    await trendPanel.getByRole('button', {name:'Last 7 days',exact:true}).click();
    await expect(trendPanel.getByText('2 registrations across 7 reported days.')).toBeVisible();
    const week=trendPanel.getByRole('button',{name:'Last 7 days',exact:true});
    await week.focus();
    const recheck=successful.page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1'+path);
    await successful.page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    expect((await recheck).status()).toBe(200);
    await expect(week).toBeFocused();
    await expect(week).toHaveAttribute('aria-pressed','true');
    const workloadPanel = successful.page.getByRole('region', {name:'Verification workload'});
    await expect(workloadPanel.getByText('No completed reviews')).toBeVisible();
    await expect(workloadPanel.locator('dl div').filter({hasText:'Pending at period end'}).locator('dd')).toHaveText('1');
    await expect(workloadPanel.getByText('Reporting period (UTC):', {exact:false})).toBeVisible();
    await workloadPanel.screenshot({path:testInfo.outputPath('platform-admin-verification-workload.png'),animations:'disabled'});
    await expect(successful.page.getByText('Synthetic Pending Review Business')).toHaveCount(0);
    const directory = await api.get(base + businesses + '?status=pending&limit=1', {headers:admin.headers});
    expect(directory.status()).toBe(200);
    expect(directory.headers()['cache-control']).toContain('no-store');
    expect(await directory.json()).toEqual({items:[{
      name:'Synthetic Pending Review Business', category:'salon', registeredAt:expect.any(String),
      verification:'pending',
    }],nextCursor:null});

    const visibleDirectory = successful.page.getByRole('region', {name:'Verification directory'});
    const filteredRead = successful.page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/v1' + businesses && url.searchParams.get('status') === 'pending';
    }, {timeout:8000});
    await visibleDirectory.getByRole('button', {name:'Awaiting verification'}).click();
    expect((await filteredRead).status()).toBe(200);
    await expect(visibleDirectory.getByText('Synthetic Pending Review Business')).toBeVisible();
    const row = visibleDirectory.locator('summary').filter({hasText:'Synthetic Pending Review Business'});
    await expect(visibleDirectory.getByText('Registered (UTC)')).toBeHidden();
    await row.press('Space');
    await expect(visibleDirectory.getByText('Registered (UTC)')).toBeVisible();
    await expect(visibleDirectory.getByText('salon',{exact:true})).toBeVisible();
    await expect(visibleDirectory.getByText('Synthetic Not Submitted Business')).toHaveCount(0);
    const newDirectoryReads=[];
    const trackRead=req=>{if(new URL(req.url()).pathname==='/api/v1'+businesses)newDirectoryReads.push(req.url());};
    successful.page.on('request',trackRead);
    const find=visibleDirectory.getByRole('searchbox',{name:'Find on this page'});
    await find.fill('does not match');
    await expect(visibleDirectory.getByRole('status')).toContainText('No matches on page 1.');
    await expect(row).toHaveCount(0);
    await find.fill('SALON');
    await expect(visibleDirectory.getByRole('status')).toContainText('1 of 1 business matches on page 1.');
    await expect(row).toBeVisible();
    expect(newDirectoryReads).toEqual([]);
    successful.page.off('request',trackRead);
    await visibleDirectory.screenshot({path:testInfo.outputPath('platform-admin-directory-find-test-data.png'),animations:'disabled'});
    await visibleDirectory.getByRole('button',{name:'Clear search'}).click();
    await expect(find).toBeFocused();

    // Fill one complete filtered page so this uses the actual opaque server cursor.
    for (let i = 1; i <= 20; i++) await createBusiness(owner, 'Synthetic Pagination Business ' + i);
    await visibleDirectory.getByRole('button', {name:'Not submitted'}).click();
    await expect(visibleDirectory.getByText('20 businesses on page 1.')).toBeVisible();
    await expect(visibleDirectory.getByText('Synthetic Not Submitted Business', {exact:true})).toHaveCount(0);
    await visibleDirectory.getByRole('button', {name:'Next page'}).click();
    await expect(visibleDirectory.getByText('1 business on page 2.')).toBeVisible();
    await expect(visibleDirectory.getByText('Synthetic Not Submitted Business', {exact:true})).toBeVisible();
    await expect(visibleDirectory.getByText('Synthetic Pending Review Business', {exact:true})).toHaveCount(0);

    const forbidden = await loadDashboard(owner);
    expect(forbidden.overview.status()).toBe(403);
    await expect(forbidden.page.getByRole('heading', {name:'Business insights'})).toHaveCount(0);
    await expect(forbidden.page.getByText('Registered businesses', {exact:true})).toHaveCount(0);
    const deniedList = forbidden.page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1' + businesses,
      {timeout:8000});
    await forbidden.page.getByRole('region', {name:'Verification directory'})
      .getByRole('button', {name:'Awaiting verification'}).click();
    expect((await deniedList).status()).toBe(403);
    await expect(forbidden.page.getByText('Synthetic Pending Review Business')).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await api.dispose();
  }
});
