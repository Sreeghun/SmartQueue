import { expect, test } from '@playwright/test';

test('queue retains the last snapshot on refresh failure and clears it when access is revoked', async ({ page }) => {
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { challenge_id: 'browser-fixture' } }));
  await page.route('**/api/v1/auth/verify-otp', route => route.fulfill({
    json: { access_token: 'browser-fixture', user_id: 'fixture-user' },
  }));
  await page.route('**/api/v1/tenants?*', route => route.fulfill({
    json: { items: [{ id: 'fixture-tenant', name: 'Test business', role: 'manager', timezone: 'Asia/Kolkata' }] },
  }));
  let status = 200;
  let selectedDay;
  await page.route('**/api/v1/schedule/queue?*', route => {
    selectedDay = new URL(route.request().url()).searchParams.get('day');
    if (status !== 200) return route.fulfill({ status, json: { message: 'Queue unavailable' } });
    return route.fulfill({ json: [{
      id: 'fixture-reservation', token_number: selectedDay === 'tomorrow' ? 43 : 42,
      status: 'confirmed', ahead: null,
      slot: {
        service: 'Consultation', professional: 'Test professional', allocation: 'appointment_only',
        timezone: 'Asia/Kolkata', starts_at: '2026-12-08T08:00:00Z',
        estimated_finish: '2026-12-08T08:30:00Z',
      },
    }] });
  });
  await page.goto('/queue');
  await page.getByLabel('Email').fill('browser@example.com');
  await page.getByRole('button', { name: 'Request code' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByText('WF-0042')).toBeVisible();
  const refresh = page.getByRole('button', { name: 'Refresh' });
  const checkIn = page.getByRole('button', { name: 'Check in' });
  status = 503;
  await refresh.click();
  await expect(page.getByRole('status')).toContainText('Showing the last successful update');
  await expect(page.getByText('WF-0042')).toBeVisible();
  await expect(checkIn).toBeDisabled();
  status = 200;
  await refresh.click();
  await expect(checkIn).toBeEnabled();
  await page.getByLabel('Reservation date').selectOption('tomorrow');
  await expect(page.getByText('WF-0043')).toBeVisible();
  expect(selectedDay).toBe('tomorrow');
  await expect(page.getByText('WF-0042')).toHaveCount(0);
  status = 403;
  await refresh.click();
  await expect(page.getByText('WF-0043')).toHaveCount(0);
});

test('keyboard users can skip to the queue workspace', async ({ page }) => {
  await page.goto('/preview');
  await expect(page.getByRole('heading', { name: 'Staff workspace' })).toBeVisible();

  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeInViewport();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('main')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Live queue' })).toBeVisible();
});

test('queue search and unauthorized mock state are reachable', async ({ page }) => {
  await page.goto('/preview');
  const queue = page.getByRole('table', { name: 'Synthetic queue tokens' });
  await expect(queue.getByRole('rowheader', { name: 'A038' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find token' }).fill('A039');
  const waitingToken = queue.getByRole('row').filter({ hasText: 'A039' });
  await expect(waitingToken).toContainText('5–10 min');
  await expect(queue.getByRole('rowheader', { name: 'A038' })).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Mock state' }).selectOption('unauthorized');
  await expect(page.getByRole('status')).toContainText('access to this queue');
  await expect(queue).toHaveCount(0);
});

test.describe('narrow viewport with reduced motion', () => {
  test.use({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });

  test('theme controls remain usable and the page fits the viewport', async ({ page }) => {
    await page.goto('/preview');
    const themeButton = page.getByRole('button', { name: 'Light mode' });
    await expect(themeButton).toBeInViewport();
    await expect(themeButton).toHaveCSS('color-scheme', 'dark');
    await themeButton.click();
    const switchedButton = page.getByRole('button', { name: 'Dark mode' });
    await expect(switchedButton).toHaveCSS('color-scheme', 'light');

    const layout = await switchedButton.evaluate((button) => ({
      overflows: document.documentElement.scrollWidth > window.innerWidth,
      duration: getComputedStyle(button).transitionDuration,
    }));
    expect(layout.overflows).toBe(false);
    const durationMs = Number.parseFloat(layout.duration)
      * (layout.duration.endsWith('ms') ? 1 : 1000);
    expect(durationMs).toBeLessThanOrEqual(0.02);
  });
});

test('customer date navigation fetches selected business-local day and clears previous slots', async ({ page }) => {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(now);
  const get = type => parts.find(p=>p.type===type).value;
  const first = new Date(`${get('year')}-${get('month')}-${get('day')}T12:00:00Z`);
  const day = offset => new Date(first.getTime()+offset*86400000).toISOString().slice(0,10);
  const slot = { id:'first-slot', tenant_id:'fixture-tenant', professional_id:'first-professional', service_id:'first-service', business:'Calendar fixture', category:'salon', timezone:'Asia/Kolkata', professional:'Fixture stylist', specialty:'Styling', service:'Fixture haircut', starts_at:`${day(1)}T04:00:00Z`, ends_at:`${day(1)}T04:30:00Z`, duration_min:30, buffer_min:0, allocation:'appointment', available:true, published:true, estimated_start:`${day(1)}T04:00:00Z`, estimated_finish:`${day(1)}T04:30:00Z`, upper_finish:`${day(1)}T04:30:00Z` };
  await page.route('**/api/v1/schedule/catalog?*', route => {
    const params=new URL(route.request().url()).searchParams;
    return route.fulfill({json:params.get('day')===day(2)?[]:[slot]});
  });
  await page.goto('/book');
  await page.getByRole('button',{name:'Explore availability'}).click();
  await expect(page.getByRole('button',{name:/Fixture stylist · Fixture haircut/})).toBeVisible();
  await page.locator('.wf-date-panel input[type=date]').fill(day(2));
  await expect(page.getByText('No available time in this selection.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:/Fixture stylist · Fixture haircut/})).toHaveCount(0);
});
