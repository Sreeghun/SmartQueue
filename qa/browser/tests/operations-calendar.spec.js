import { expect, test } from '@playwright/test';

test('staff calendar filters capacity and opens reception booking on a narrow screen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const starts = new Date().toISOString();
  const interval = {
    id: 'calendar-slot', professional: 'Test professional', service: 'Test service',
    starts_at: starts, duration_min: 30, buffer_min: 5, allocation: 'walk_in',
    published: false, available: true, timezone: 'Asia/Kolkata', branch_name: 'Calendar East',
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
  await page.goto('/operations?tab=calendar');
  await page.getByLabel('Email').fill('staff@example.com');
  await page.getByRole('button', { name: 'Request code' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  const calendar = page.getByRole('region', { name: 'Appointment calendar' });
  await expect(calendar.getByText('Test professional · Test service')).toBeVisible();
  await expect(calendar.getByText('Calendar East',{exact:false})).toBeVisible();
  await expect(calendar.getByText('Walk-in reserve · Open · Internal')).toBeVisible();
  await calendar.getByRole('button',{name:'Day grid'}).click();
  await expect(calendar.getByRole('list',{name:'Loaded intervals'})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('calendar-grid.png'),animations:'disabled'});
  await calendar.getByRole('button',{name:'Week overview'}).click();
  await expect(calendar.getByText('Not loaded',{exact:true})).toHaveCount(6);
  expect(fetchedDays[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await calendar.getByLabel('Capacity').selectOption('appointment');
  await expect(calendar.getByText('No loaded intervals', { exact: false })).toBeVisible();
  await calendar.getByLabel('Capacity').selectOption('walk_in');
  await calendar.getByRole('button', { name: 'Next week' }).click();
  await expect(calendar.getByText('No loaded intervals', { exact: false })).toBeVisible();
  const retainedDay=fetchedDays.at(-1);
  expect(retainedDay).not.toBe(fetchedDays[0]);
  await page.getByRole('link',{name:'Overview',exact:true}).click();
  await page.getByRole('link',{name:'Calendar',exact:true}).click();
  const selectedName=new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
    .format(new Date(retainedDay+'T12:00:00Z'));
  await expect(calendar.getByRole('button',{name:selectedName})).toHaveAttribute('aria-pressed','true');
  await calendar.getByRole('button', { name: 'Today' }).click();
  expect(await calendar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await calendar.getByRole('button', { name: 'Reserve at reception' }).click();
  await expect(page).toHaveURL(/\/operations\?tab=reception/);
  await expect(page.getByLabel('Reserved interval')).toHaveValue('calendar-slot');
  await expect(page.getByLabel('Reserved interval').locator('option:checked')).toContainText('Calendar East');
  await expect(calendar).toHaveCount(0);
});


test('owner creates a service counter and assigns existing staff', async ({ page }) => {
  const tenant = { id: 'counter-tenant', name: 'Counter business', timezone: 'Asia/Kolkata', role: 'owner', status: 'active' };
  const session = { session_id: 'counter-session', user_id: 'counter-owner', expires_at: new Date(Date.now()+1800000).toISOString(), can_use_operations: true, can_use_queue: true };
  const member = { user_id: 'staff-a123', role: 'receptionist' };
  const service = { id: 'counter-service', active: true, duration_min: 30, name: 'Consultation' };
  const counters = [];
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (path === '/queue/counters' && request.method() === 'POST') {
      expect(request.headers()['x-tenant-id']).toBe(tenant.id);
      expect(request.postDataJSON()).toEqual({ name:'Desk A', service_id:service.id });
      const counter = { id:'desk-a', assigned_user_ids:[], ...request.postDataJSON() };
      counters.push(counter);
      return route.fulfill({ status:201, json:counter });
    }
    if (path === '/queue/counters/desk-a/assignments/staff-a123') {
      expect(request.method()).toBe('PUT');
      expect(request.headers()['x-tenant-id']).toBe(tenant.id);
      expect(request.postDataJSON()).toEqual({ assigned:true });
      counters[0].assigned_user_ids.push(member.user_id);
      return route.fulfill({ json:{ assigned:true } });
    }
    const data = {
      '/auth/web/session':session,
      '/tenants':{items:[tenant]},
      '/services':{items:[service]},
      '/schedule/professionals':[],
      '/schedule/slots':[],
      '/schedule/reception-bookings':[],
      '/schedule/recurring':[],
      '/staff/members':[],
      '/staff/invitations':[],
      '/staff/audit':[],
      '/queue/counter-staff':[member],
      '/queue/counters':counters,
    }[path];
    return route.fulfill(data ? {json:data} : {status:404});
  });
  await page.goto('/operations?tab=service-counters');
  const workspace = page.locator('#service-counters');
  await workspace.getByLabel('Counter name').fill('Desk A');
  await workspace.getByLabel('Counter service').selectOption(service.id);
  await workspace.getByRole('button',{name:'Create counter'}).click();
  await expect(workspace.getByRole('heading',{name:'Desk A'})).toBeVisible();
  await workspace.getByLabel('Staff for Desk A').selectOption(member.user_id);
  await workspace.getByRole('button',{name:'Assign staff'}).click();
  await expect(workspace.getByText('Staff assigned.',{exact:true})).toBeVisible();
  await expect(workspace.getByRole('button',{name:'Remove staff-a1 from Desk A'})).toBeVisible();
});
