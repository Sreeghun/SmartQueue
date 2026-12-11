import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Los_Angeles' });

test('group checkout reuses the confirmation key after a lost or partial receipt', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const day = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const session = {
    session_id: 'group-session', user_id: 'group-user',
    expires_at: new Date(Date.now() + 1800000).toISOString(), can_use_operations: false, can_use_queue: false,
  };
  const dependent = { id: 'dependent-example', name: 'Casey Example' };
  const start = day + 'T10:00:00Z';
  const finish = day + 'T10:30:00Z';
  const upper = day + 'T10:45:00Z';
  const slots = [
    { id: 'haircut-slot', professional: 'Stylist One', service: 'Haircut', professional_id: 'stylist-1', service_id: 'cut' },
    { id: 'nails-slot', professional: 'Stylist Two', service: 'Nail care', professional_id: 'stylist-2', service_id: 'nails' },
  ].map(slot => ({
    ...slot, tenant_id: 'test-studio', business: 'Sample Group Studio', category: 'salon', timezone: 'UTC',
    specialty: 'Salon', starts_at: start, ends_at: upper, estimated_start: start, estimated_finish: finish,
    upper_finish: upper, duration_min: 30, buffer_min: 15, allocation: 'appointment', available: true, published: true,
  }));
  const expectedItems = [{ slot_id: slots[0].id, dependent_id: null }, { slot_id: slots[1].id, dependent_id: dependent.id }];
  const writes = [];
  const cancellations = [];
  let receipt;
  await page.route('**/api/v1/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    if (path === '/auth/web/session') return route.fulfill({ json: session });
    if (path === '/account/dependents') return route.fulfill({ json: { items: [dependent] } });
    if (path === '/schedule/catalog') return route.fulfill({ json: receipt ? [] : slots });
    if (path === '/schedule/bookings') return route.fulfill({ json: receipt?.items ?? [] });
    if (path === '/schedule/booking-groups/preview' || path === '/schedule/booking-groups') {
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      if (req.method() === 'GET') return route.fulfill({ json: receipt ? [receipt] : [] });
      const payload = req.postDataJSON();
      const estimate = { estimated_finish: finish, upper_finish: upper, deadline: payload.deadline, risk: 'tight' };
      expect(payload.items).toEqual(expectedItems);
      if (path.endsWith('/preview')) {
        expect(payload.accept_risk).toBe(false);
        return route.fulfill({ json: { ...estimate, slots } });
      }
      expect(payload.accept_risk).toBe(true);
      writes.push({ payload, key: req.headers()['idempotency-key'] });
      if (!receipt) {
        receipt = {
          ...estimate, id: 'private-group',
          items: slots.map((slot, index) => ({
            id: 'booking-' + index, status: 'confirmed', token_number: index + 1, version: 1,
            source: 'self', slot, dependent: index ? dependent : null, ...estimate,
          })),
        };
        return route.abort('connectionreset');
      }
      if (writes.length === 2) return route.fulfill({ status: 201, json: {...receipt,items:receipt.items.slice(0,1)} });
      return route.fulfill({ status: 201, json: receipt });
    }
    if (path === '/schedule/booking-groups/private-group/cancel') {
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.method()).toBe('POST');
      cancellations.push(req.postDataJSON());
      const cancelled = receipt.items.map(item => ({ ...item, status: 'cancelled', version: item.version + 1 }));
      receipt = { ...receipt, items: cancelled };
      return route.fulfill({ json: { id: receipt.id, items: cancelled.map(({id,version,status})=>({id,version,status})) } });
    }
    if (path === '/schedule/reschedule-proposals') return route.fulfill({ json: [] });
    if (path.startsWith('/appointment-waitlist')) return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/book');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.getByRole('button', { name: 'Explore availability' }).click();
  const dialog = page.getByRole('dialog', { name: 'Book your visit' });
  await dialog.getByRole('button', { name: 'Book multiple visits' }).click();
  const add = dialog.getByRole('button', { name: 'Add selected appointment to group' });
  await expect(add).toBeDisabled();
  await dialog.getByRole('button', { name: /Stylist One.*Haircut/ }).click();
  await add.click();
  await expect(add).toBeDisabled();
  await dialog.getByRole('button', { name: /Stylist Two.*Nail care/ }).click();
  await dialog.getByRole('combobox', { name: 'Who is this appointment for?' }).selectOption(dependent.id);
  await add.click();
  await dialog.getByLabel('Group finish-by deadline', { exact: false }).fill(day + 'T10:40');
  await dialog.getByRole('button', { name: 'Review group appointments' }).click();
  await expect(dialog.getByText('Estimated group finish')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Confirm all appointments' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /I accept that this group/ }).check();
  await dialog.getByRole('button', { name: 'Confirm all appointments' }).click();
  await dialog.getByRole('button', { name: 'Retry group confirmation' }).click();
  await expect(dialog.getByRole('region',{name:'Group appointment selection'}).getByRole('alert'))
    .toHaveText('The full group booking could not be verified.');
  await expect(page.getByText('Group booking confirmed.', { exact: false })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Retry group confirmation' }).click();
  await expect(page.getByText('Group booking confirmed.', { exact: false })).toBeVisible();
  expect(writes).toHaveLength(3);
  expect(writes[0].key).toBeTruthy();
  expect(writes[0].payload.deadline).toBe(day + 'T10:40:00.000Z');
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[2]).toEqual(writes[0]);

  await page.reload();
  const groups = page.getByRole('region', { name: 'Private group receipts' });
  await groups.getByRole('button', { name: 'View group bookings' }).click();
  await groups.getByText('Sample Group Studio · 2 appointments · WF-0001', { exact: true }).click();
  await expect(groups.getByText('Haircut · Myself', { exact: true })).toBeVisible();
  await expect(groups.getByText('Nail care · Casey Example', { exact: true })).toBeVisible();
  await expect(groups.getByText('WF-0002 · confirmed', { exact: true })).toBeVisible();
  await groups.getByRole('button', { name: 'Cancel entire group' }).click();
  await expect(groups.getByText('Cancel all 2 appointments?', { exact: true })).toBeVisible();
  expect(cancellations).toHaveLength(0);
  await groups.getByRole('button', { name: 'Keep appointments' }).click();
  expect(cancellations).toHaveLength(0);
  await groups.getByRole('button', { name: 'Cancel entire group' }).click();
  await groups.getByRole('button', { name: 'Confirm group cancellation' }).click();
  await expect(groups.getByText('WF-0002 · cancelled', { exact: true })).toBeVisible();
  expect(cancellations).toEqual([{members:[{booking_id:'booking-0',expected_version:1},{booking_id:'booking-1',expected_version:1}]}]);
  await expect(groups.getByRole('button', { name: 'Cancel entire group' })).toHaveCount(0);
});
