import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const port = Number(process.env.SMARTQUEUE_GROUP_API_PORT ?? 8198);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a valid group test API port.');
const base = `http://127.0.0.1:${port}/api/v1`;
const web = { Origin: 'https://winterfell.test', 'X-Winterfell-Web': '1' };
const groupPath = '/schedule/booking-groups';
test.use({timezoneId:'America/Los_Angeles'});

test('real group checkout keeps parallel attendees private and tracks individual changes', async ({ page, playwright }) => {
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING !== '1', 'Requires the isolated loopback group booking test API.');
  test.setTimeout(60_000);
  const contexts = [];
  async function call(api, path, { method = 'GET', headers, data, status = 200 } = {}) {
    const response = await api.fetch(base + path, { method, headers, data, maxRedirects: 0 });
    expect(response.status(), method + ' ' + path).toBe(status);
    return await response.json();
  }
  async function signIn() {
    const api = await playwright.request.newContext();
    contexts.push(api);
    const { challenge_id } = await call(api, '/auth/register', {
      method: 'POST', status: 202, data: { channel: 'email', identifier: `group+${randomUUID()}@example.com` },
    });
    const response = await api.post(base + '/auth/web/verify-otp', {
      headers: web, data: { challenge_id, code: '640625' },
    });
    expect(response.status()).toBe(200);
    const session = await response.json();
    const cookie = response.headers()['set-cookie']?.split(';', 1)[0];
    expect(cookie).toMatch(/^__Host-wf_session=/);
    return { api, cookie, headers: { ...web, Cookie: cookie, 'X-Winterfell-Session': session.session_id } };
  }
  function create(actor, path, data, scope = {}) {
    return call(actor.api, path, {
      method: 'POST', status: 201, data,
      headers: { ...actor.headers, ...scope, 'Idempotency-Key': randomUUID() },
    });
  }

  try {
    const owner = await signIn();
    const customer = await signIn();
    const tenant = await create(owner, '/tenants', {
      name: 'Group Booking Fixture ' + randomUUID().slice(0, 8), slug: 'qa-' + randomUUID(), category: 'salon', timezone: 'UTC',
    });
    const scope = { 'X-Tenant-ID': tenant.id };
    const firstService = await create(owner, '/services', { name: 'Group Haircut', duration_min: 30, capacity: 1 }, scope);
    const secondService = await create(owner, '/services', { name: 'Group Nail Care', duration_min: 30, capacity: 1 }, scope);
    const firstProfessional = await create(owner, '/schedule/professionals', {
      name: 'Test Stylist', specialty: firstService.name,
    }, scope);
    const secondProfessional = await create(owner, '/schedule/professionals', {
      name: 'Test Specialist', specialty: secondService.name,
    }, scope);
    const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    function publish(service, professional, time) {
      return create(owner, '/schedule/slots', {
        service_id: service.id, professional_id: professional.id, starts_at: day + 'T' + time + ':00Z',
        buffer_min: 10, allocation: 'appointment', published: true,
      }, scope);
    }
    const first = await publish(firstService, firstProfessional, '10:00');
    const second = await publish(secondService, secondProfessional, '10:10');
    const replacement = await publish(secondService, secondProfessional, '11:00');
    const dependent = await create(customer, '/account/dependents', { name: 'Sample Group Dependent', confirm_authority: true });

    // Forward actual browser requests to the isolated API while binding the fixture session.
    await page.route('**/api/v1/**', async route => {
      const req = route.request();
      const incoming = await req.allHeaders();
      const url = new URL(req.url());
      const headers = { ...web, Cookie: customer.cookie };
      for (const key of ['content-type', 'x-winterfell-session', 'idempotency-key']) {
        if (incoming[key]) headers[key] = incoming[key];
      }
      const response = await customer.api.fetch(base + url.pathname.slice('/api/v1'.length) + url.search, {
        method: req.method(), headers, data: req.postDataBuffer() ?? undefined, maxRedirects: 0,
      });
      await route.fulfill({ status: response.status(), contentType: 'application/json', body: await response.body() });
    });
    await page.goto('/book');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    const card = page.getByRole('article').filter({ has: page.getByRole('heading', { name: tenant.name, exact: true }) });
    await card.getByRole('button', { name: 'Explore availability' }).click();
    const dialog = page.getByRole('dialog', { name: 'Book your visit' });
    await dialog.getByRole('button', { name: 'Book multiple appointments' }).click();
    const add = dialog.getByRole('button', { name: 'Add selected appointment to group' });
    await dialog.getByRole('button', { name: /10:00.*Test Stylist · Group Haircut/ }).click();
    await add.click();
    await dialog.getByRole('button', { name: /10:10.*Test Specialist · Group Nail Care/ }).click();
    await dialog.getByRole('combobox', { name: 'Who is this appointment for?' }).selectOption(dependent.id);
    await add.click();
    await dialog.getByLabel(/Group finish-by deadline/).fill(day+'T12:00');
    await dialog.getByRole('button', { name: 'Review group appointments' }).click();
    await expect(dialog.getByText('Estimated group finish')).toBeVisible();
    await dialog.getByRole('button', { name: 'Confirm all appointments' }).click();
    await expect(page.getByText('Group booking confirmed.', { exact: false })).toBeVisible();

    const groups = page.getByRole('region', { name: 'Private group receipts' });
    await groups.getByText(tenant.name + ' · 2 appointments', { exact: false }).click();
    await expect(groups.getByText('Group Haircut · Myself', { exact: true })).toBeVisible();
    await expect(groups.getByText('Group Nail Care · ' + dependent.name, { exact: true })).toBeVisible();
    const [receipt] = await call(customer.api, groupPath, { headers: customer.headers });
    expect(receipt.items.map(item => item.slot.id)).toEqual([first.id, second.id]);
    expect(receipt.items[1].dependent).toEqual(dependent);
    expect(Date.parse(receipt.deadline)).toBe(Date.parse(day+'T12:00:00Z'));
    expect(await call(owner.api, groupPath, { headers: owner.headers })).toEqual([]);
    await call(owner.api, groupPath + '/' + receipt.id, { headers: owner.headers, status: 404 });
    const staffVisits = await call(owner.api, '/schedule/reception-bookings', { headers: { ...owner.headers, ...scope } });
    expect(staffVisits).toHaveLength(2);
    expect(staffVisits.map(item => item.id).sort()).toEqual(receipt.items.map(item => item.id).sort());
    for (const item of staffVisits) expect(item).not.toHaveProperty('dependent');

    const reservations = page.locator('#my-bookings').getByRole('article');
    const dependentVisit = reservations.filter({ hasText: 'Booked for ' + dependent.name });
    await dependentVisit.getByRole('button', { name: 'Change appointment time' }).click();
    const move = page.getByRole('dialog', { name: 'Change appointment time' });
    await move.getByLabel('New appointment time').selectOption(replacement.id);
    await move.getByRole('button', { name: 'Confirm new time' }).click();
    await expect(move).toBeHidden();
    const [moved] = await call(customer.api, groupPath, { headers: customer.headers });
    expect(moved.items.map(item => item.slot.id)).toEqual([first.id, replacement.id]);
    expect(moved.items[1].dependent).toEqual(dependent);

    const firstVisit=reservations.filter({ has: page.getByRole('heading', { name: firstService.name, exact: true }) });
    await firstVisit.getByRole('button', { name: 'Cancel booking' }).click();
    await firstVisit.getByRole('button', { name: 'Confirm cancellation' }).click();
    await expect(groups.getByText(/WF-0001 · cancelled/)).toBeVisible();
    const [cancelled] = await call(customer.api, groupPath, { headers: customer.headers });
    expect(cancelled.items.map(item => item.status)).toEqual(['cancelled', 'confirmed']);
  } finally {
    await Promise.all(contexts.map(api => api.dispose()));
  }
});
