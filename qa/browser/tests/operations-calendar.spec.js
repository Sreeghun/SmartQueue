import { expect, test } from '@playwright/test';

test('staff calendar filters capacity and opens reception booking on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const starts = new Date().toISOString();
  const interval = {
    id: 'calendar-slot', professional: 'Test professional', service: 'Test service',
    starts_at: starts, duration_min: 30, buffer_min: 5, allocation: 'walk_in',
    published: false, available: true, timezone: 'Asia/Kolkata',
  };
  const fetchedDays = [];
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/schedule/slots') fetchedDays.push(url.searchParams.get('day'));
    if (path === '/auth/web/session') return route.fulfill({ status: 401, json: { message: 'Not signed in' } });
    const fixture = {
      '/auth/login': { challenge_id: 'calendar-fixture' },
      '/auth/web/verify-otp': { session_id: 'calendar-fixture', user_id: 'fixture-user', expires_at: new Date(Date.now()+1800000).toISOString(), can_use_operations: true, can_use_queue: true },
      '/tenants': { items: [{ id: 'calendar-tenant', name: 'Calendar business', timezone: 'Asia/Kolkata', role: 'receptionist', status: 'active' }] },
      '/services': { items: [] },
      '/schedule/professionals': [],
      '/schedule/slots': [interval],
      '/schedule/reception-bookings': [],
    }[path];
    await route.fulfill(fixture ? { json: fixture } : { status: 404 });
  });
  await page.goto('/operations');
  await page.getByLabel('Email').fill('staff@example.com');
  await page.getByRole('button', { name: 'Request code' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  const calendar = page.getByRole('region', { name: 'Appointment calendar' });
  await expect(calendar.getByText('Test professional · Test service')).toBeVisible();
  expect(fetchedDays[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await calendar.getByLabel('Capacity').selectOption('appointment');
  await expect(calendar.getByText('No loaded intervals', { exact: false })).toBeVisible();
  await calendar.getByLabel('Capacity').selectOption('walk_in');
  await calendar.getByRole('button', { name: 'Next week' }).click();
  await expect(calendar.getByText('No loaded intervals', { exact: false })).toBeVisible();
  expect(fetchedDays.at(-1)).not.toBe(fetchedDays[0]);
  await calendar.getByRole('button', { name: 'Today' }).click();
  await calendar.getByRole('button', { name: 'Reserve at reception' }).click();
  await expect(page.getByLabel('Reserved interval')).toHaveValue('calendar-slot');
  expect(await calendar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});
