import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const port = Number(process.env.SMARTQUEUE_GROUP_API_PORT ?? 8188);
const origin = 'https://winterfell.test';
const path = '/platform/admin/overview';
const web = { Origin: origin, 'X-Winterfell-Web': '1' };

test('local Platform Admin renders real registration totals only for the configured account', async ({browser, playwright}, testInfo) => {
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
    const one = await createBusiness(owner, 'Synthetic Pending Review Business');
    await createBusiness(owner, 'Synthetic Not Submitted Business');
    const submitted = await api.post(base + '/business-verification/request', {
      headers:{...owner.headers,'X-Tenant-ID':one.id},
      data:{attested:true},
    });
    expect(submitted.status()).toBe(200);

    async function loadDashboard(actor) {
      const context = await browser.newContext({baseURL:'http://127.0.0.1:3198', viewport:{width:390,height:844},
        reducedMotion:'reduce'});
      contexts.push(context);
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const req = route.request();
        const localPath = new URL(req.url()).pathname.slice('/api/v1'.length);
        if (![path,'/auth/web/session'].includes(localPath) || req.method() !== 'GET') {
          return route.fulfill({status:404,json:{}});
        }
        const incoming = await req.allHeaders();
        const headers = {...web,Cookie:actor.cookie};
        if (incoming['x-winterfell-session']) {
          headers['X-Winterfell-Session'] = incoming['x-winterfell-session'];
        }
        const response = await api.get(base + localPath, {headers,maxRedirects:0});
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
    await expect(successful.page.getByRole('heading', {name:'Business insights'})).toBeVisible();
    await expect(successful.page.getByText('Subscription status unavailable.')).toBeVisible();
    await expect(successful.page.getByText('Synthetic Pending Review Business')).toHaveCount(0);
    await successful.page.screenshot({path:testInfo.outputPath('platform-admin-db-preview.png'),fullPage:true,animations:'disabled'});

    const forbidden = await loadDashboard(owner);
    expect(forbidden.overview.status()).toBe(403);
    await expect(forbidden.page.getByRole('heading', {name:'Business insights'})).toHaveCount(0);
    await expect(forbidden.page.getByText('Registered businesses', {exact:true})).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await api.dispose();
  }
});
