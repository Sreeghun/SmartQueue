import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const loopbackApi = 'http://127.0.0.1:8199/api/v1';

test('Expo web checks out a real group, reopens its private receipt and manages each appointment', async ({ page, playwright }, testInfo) => {
  test.skip(process.env.SMARTQUEUE_ACTUAL_GROUP_BOOKING !== '1', 'Requires the isolated loopback group booking test API.');
  test.setTimeout(60_000);
  const api = await playwright.request.newContext();
  try {
    async function call(path, method = 'GET', data, headers = {}, expectedStatus = 200) {
      const response = await api.fetch(loopbackApi + path, { method, data, headers, maxRedirects: 0 });
      expect(response.status(), method + ' ' + path).toBe(expectedStatus);
      return await response.json();
    }

    async function register() {
      const identifier = 'mobile-group+' + randomUUID() + '@example.com';
      const { challenge_id } = await call('/auth/register', 'POST', { channel: 'email', identifier }, {}, 202);
      const { access_token } = await call('/auth/verify-otp', 'POST', { challenge_id, code: '640625' });
      return { identifier, headers: { Authorization: 'Bearer ' + access_token } };
    }

    const owner = await register();
    const customerEmail = 'mobile-group+' + randomUUID() + '@example.com';
    let customerHeaders;
    const cancellationWrites = [];
    let refuseNextCancellation = true;
    const suffix = randomUUID().slice(0, 8);
    function create(path, data, headers = owner.headers) {
      return call(path, 'POST', data, { ...headers, 'Idempotency-Key': randomUUID() }, 201);
    }
    const tenant = await create('/tenants', {
      name: 'Mobile Group Studio ' + suffix, slug: 'qa-mobile-group-' + suffix, category: 'salon', timezone: 'Asia/Kolkata',
    });
    const scoped = { ...owner.headers, 'X-Tenant-ID': tenant.id };
    const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    async function publish(serviceName, professionalName) {
      const service = await create('/services', { name: serviceName, duration_min: 25, capacity: 1 }, scoped);
      const professional = await create('/schedule/professionals', { name: professionalName, specialty: serviceName }, scoped);
      return create('/schedule/slots', {
        service_id: service.id, professional_id: professional.id, starts_at: day + 'T08:00:00Z',
        buffer_min: 5, allocation: 'appointment', published: true,
      }, scoped);
    }
    const first = await publish('Mobile Intake', 'Mobile First');
    const second = await publish('Mobile Follow-up', 'Mobile Second');
    const replacement = await create('/schedule/slots', {
      service_id: second.service_id, professional_id: second.professional_id, starts_at: day + 'T09:00:00Z',
      buffer_min: 5, allocation: 'appointment', published: true,
    }, scoped);
    await page.route('**/api/v1/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const incoming = req.headers();
      const headers = {};
      for (const key of ['content-type', 'authorization', 'idempotency-key']) {
        if (incoming[key]) headers[key] = incoming[key];
      }
      if (req.method() === 'PATCH' && url.pathname.includes('/schedule/bookings/')) {
        cancellationWrites.push({ path: url.pathname, data: req.postDataJSON() });
        if (refuseNextCancellation) {
          refuseNextCancellation = false;
          return route.fulfill({ status: 409, json: { code: 'STALE', message: 'Simulated stale review' } });
        }
      }
      const response = await api.fetch(loopbackApi + url.pathname.slice('/api/v1'.length) + url.search, {
        method: req.method(), headers, data: req.postDataBuffer() ?? undefined, maxRedirects: 0,
      });
      if (url.pathname === '/api/v1/auth/verify-otp' && response.ok()) {
        const { access_token } = await response.json();
        customerHeaders = { Authorization: 'Bearer ' + access_token };
      }
      await route.fulfill({ status: response.status(), body: await response.body(), contentType: 'application/json' });
    });
    await page.goto('/');
    await page.getByRole('tab', { name: 'Profile' }).click();
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('Email', { exact: true }).fill(customerEmail);
    await page.getByRole('button', { name: 'Request code' }).click();
    await page.getByLabel('Six-digit verification code').fill('640625');
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
    const dependent = await create('/account/dependents', {
      name: 'Mobile Fixture Dependent', confirm_authority: true,
    }, customerHeaders);

    await page.getByRole('tab', { name: 'Explore' }).click();
    await page.getByLabel('Search', { exact: true }).fill(tenant.name);
    await page.getByRole('button', { name: 'Explore availability' }).click();
    await page.getByRole('button', { name: 'Start group booking' }).click();
    await page.getByRole('button', { name: /Mobile First · Mobile Intake/ }).click();
    await page.getByRole('button', { name: 'Add Mobile Intake to group' }).click();
    await page.getByRole('button', { name: /Mobile Second · Mobile Follow-up/ }).first().click();
    await page.getByRole('radio', { name: dependent.name }).click();
    await page.getByRole('button', { name: 'Add Mobile Follow-up to group' }).click();
    await page.getByRole('button', { name: 'Set group finish-by time' }).click();
    await expect(page.getByLabel('Group finish-by date')).toHaveValue(day);
    await page.getByLabel('Group finish-by time').fill('15:30');
    await page.getByRole('button', { name: 'Review group availability' }).click();
    await expect(page.getByText(/Estimated group finish/)).toBeVisible();
    await expect(page.getByText(/Finish by .*3:30 pm/)).toBeVisible();
    await page.getByLabel('Group finish-by time').scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath('mobile-group-finish-by.png'),animations:'disabled'});
    await page.getByRole('button', { name: 'Confirm all appointments' }).click();
    await expect(page.getByRole('heading', { name: 'Group booking confirmed' })).toBeVisible();

    const [receipt] = await call('/schedule/booking-groups', 'GET', undefined, customerHeaders);
    expect(receipt.items.map(item => item.slot.id)).toEqual([first.id, second.id]);
    expect(receipt.items[1].dependent).toEqual(dependent);
    expect(Date.parse(receipt.deadline)).toBe(Date.parse(day+'T10:00:00Z'));
    const token = 'WF-' + String(receipt.items[0].token_number).padStart(4, '0');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('tab', { name: 'My Token' }).click();
    await page.getByRole('button', { name: 'View receipt for ' + tenant.name + ' · ' + token }).click();
    await expect(page.getByText('Mobile Follow-up · ' + dependent.name, { exact: true })).toBeVisible();
    expect(await call('/schedule/booking-groups', 'GET', undefined, owner.headers)).toEqual([]);
    await call('/schedule/booking-groups/' + receipt.id, 'GET', undefined, owner.headers, 404);

    const dependentAppointment = page.getByText('Booked for ' + dependent.name, { exact: true }).locator('..');
    await dependentAppointment.getByRole('button', { name: 'Change appointment time' }).click();
    await page.getByRole('button', { name: /Mobile Second/ }).click();
    await page.getByRole('button', { name: 'Confirm new time' }).click();
    await expect(page.getByText(/Appointment changed. Your new reference/)).toBeVisible();
    const moved = await call('/schedule/booking-groups/' + receipt.id, 'GET', undefined, customerHeaders);
    expect(moved.items.map(item => item.slot.id)).toEqual([first.id, replacement.id]);
    expect(moved.items[1].dependent).toEqual(dependent);

    const firstAppointment = page.getByText('Mobile Intake', { exact: true }).locator('..');
    const cancelButton = firstAppointment.getByRole('button', { name: 'Cancel booking' });
    const confirmCancel = firstAppointment.getByRole('button', { name: 'Confirm cancellation' });
    await cancelButton.click();
    await expect(firstAppointment.getByText('Cancel this visit?', { exact: true })).toBeVisible();
    await expect(firstAppointment.getByText('Mobile Intake · ' + token, { exact: true })).toBeVisible();
    await expect(firstAppointment.getByText(/Other appointments in a group are unchanged/)).toBeVisible();
    expect(cancellationWrites).toEqual([]);
    await firstAppointment.getByRole('button', { name: 'Keep appointment' }).click();
    await expect(confirmCancel).toHaveCount(0);
    expect(cancellationWrites).toEqual([]);
    await cancelButton.click();
    await confirmCancel.click();
    await expect(page.getByText(/This appointment changed. Refresh your appointments/)).toBeVisible();
    await expect(cancelButton).toBeDisabled();
    expect((await call('/schedule/booking-groups/' + receipt.id, 'GET', undefined, customerHeaders)).items
      .map(item => item.status)).toEqual(['confirmed', 'confirmed']);
    await page.getByRole('button', { name: 'Refresh appointments', exact: true }).click();
    await expect(cancelButton).toBeEnabled();
    await cancelButton.click();
    await confirmCancel.scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath('mobile-cancellation-review.png'),animations:'disabled'});
    await confirmCancel.click();
    await expect(page.getByText('Appointment ' + token + ' cancelled.')).toBeVisible();
    expect(cancellationWrites).toEqual(Array.from({length:2},()=>({
      path:'/api/v1/schedule/bookings/' + moved.items[0].id,
      data:{action:'cancel',expected_version:moved.items[0].version},
    })));
    await page.getByRole('button', { name: /^Show past appointments/ }).click();
    await expect(firstAppointment.getByText('CANCELLED', { exact: true })).toBeVisible();
    const reopen = page.getByRole('button', { name: 'View receipt for ' + tenant.name + ' · ' + token });
    if (await reopen.isVisible()) await reopen.click();
    await expect(page.getByText(token + ' · cancelled', { exact: true })).toBeVisible();
    const cancelled = await call('/schedule/booking-groups/' + receipt.id, 'GET', undefined, customerHeaders);
    expect(cancelled.items.map(item => item.status)).toEqual(['cancelled', 'confirmed']);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await api.dispose();
  }
});
