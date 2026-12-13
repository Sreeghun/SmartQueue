import { expect, test } from '@playwright/test';

test('queue retains the last snapshot on refresh failure and clears it when access is revoked', async ({ page }) => {
  await page.route('**/api/v1/auth/web/session', route => route.fulfill({ status: 401, json: { message: 'Not signed in' } }));
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { challenge_id: 'browser-fixture' } }));
  await page.route('**/api/v1/auth/web/verify-otp', route => route.fulfill({
    json: { session_id: 'browser-fixture', can_use_operations: true, can_use_queue: true, user_id: 'fixture-user', expires_at: new Date(Date.now()+1800000).toISOString() },
  }));
  await page.route('**/api/v1/tenants?*', route => route.fulfill({
    json: { items: [{ id: 'fixture-tenant', name: 'Test business', role: 'manager', status: 'active', timezone: 'Asia/Kolkata' }] },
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
  await page.route('**/api/v1/auth/web/session', route => route.fulfill({ status: 503, json: { message: 'Session service unavailable' } }));
  await page.goto('/preview');
  await expect(page.getByRole('heading', { name: 'Staff workspace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry session check' })).toBeVisible();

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
  await expect(page.getByRole('region', { name: 'Live queue' }).getByRole('status')).toContainText('access to this queue');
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
  const now = new Date("2030-01-07T09:00:00Z");
  await page.clock.setFixedTime(now);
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
  const sheet=page.getByRole('dialog',{name:'Book your visit'});
  await expect(sheet.getByRole('status').filter({hasText:'No appointments are available to book on this date.'})).toBeVisible();
  await expect(sheet.getByRole('button',{name:'Choose another date',exact:true})).toBeVisible();
  await expect(sheet.getByLabel('Jump to date')).toHaveValue(day(2));
  await expect(sheet.getByRole('button',{name:/Fixture stylist · Fixture haircut/})).toHaveCount(0);
});

test('premium booking calendar month navigation does not change chosen date until explicit selection', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({width: 390, height: 844});
  const now = new Date("2030-01-07T09:00:00Z");
  await page.clock.setFixedTime(now);
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const get = type => parts.find(p=>p.type===type).value;
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  const slot = {id:'premium-slot',tenant_id:'premium-tenant',professional_id:'professional',service_id:'service',business:'Illustration fixture',category:'salon',timezone:'Asia/Kolkata',professional:'Fixture stylist',specialty:'Styling',service:'Fixture service',starts_at:`${day}T10:00:00Z`,ends_at:`${day}T10:30:00Z`,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,estimated_start:`${day}T10:00:00Z`,estimated_finish:`${day}T10:30:00Z`,upper_finish:`${day}T10:30:00Z`};
  const requested=[];
  await page.route('**/api/v1/schedule/catalog?*', route=>{
    const date=new URL(route.request().url()).searchParams.get('day');
    if(date)requested.push(date);
    return route.fulfill({json:!date||date===day?[slot]:[]});
  });
  await page.goto('/book');
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  await expect(dialog.getByRole('button',{name:/Fixture stylist · Fixture service/})).toBeVisible();
  await expect(dialog.getByText('Illustration · salon')).toBeVisible();
  const input=dialog.locator('input[type=date]');
  await expect(input).toHaveValue(day);
  await dialog.getByRole('button',{name:'Next month'}).click();
  await expect(input).toHaveValue(day);
  expect(requested.every(d=>d===day)).toBe(true);
  await dialog.getByRole('button',{name:'Previous month'}).click();
  await dialog.getByRole('button',{name:/Fixture stylist · Fixture service/}).click();
  const summary=dialog.getByRole('complementary',{name:'Appointment summary'});
  await expect(summary.getByText('Review · Not booked yet',{exact:true})).toBeVisible();
  await expect(summary.getByText('Selected appointment start',{exact:true})).toBeVisible();
  await expect(summary.getByRole('heading',{name:'Fixture service',exact:true})).toBeVisible();
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});

test('one web sign-in survives navigation and reload; logout revokes the shared session', async ({ page }) => {
  let loginRequests = 0;
  let logoutRequests = 0;
  let authorizedRequests = 0;
  let signedIn = false;
  const metadata = { session_id: 'navigation-fixture', user_id: 'navigation-user', expires_at: new Date(Date.now()+1800000).toISOString(), can_use_operations: true, can_use_queue: true };
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (path === '/auth/web/session') return route.fulfill(signedIn ? { json: metadata } : { status: 401, json: { message: 'Not signed in' } });
    if (path === '/auth/login') {
      loginRequests++;
      return route.fulfill({ json: { challenge_id: 'navigation-fixture' } });
    }
    if (path === '/auth/web/verify-otp') {
      signedIn = true;
      return route.fulfill({ json: metadata });
    }
    if (path === '/schedule/catalog') return route.fulfill({ json: [] });
    const headers = route.request().headers();
    if (path === '/appointment-waitlist/options') {
      expect(headers['x-winterfell-session']).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      return route.fulfill({ json: { items: [] } });
    }
    if (!signedIn || headers['x-winterfell-session'] !== metadata.session_id || headers.authorization) return route.fulfill({ status: 401, json: { message: 'Invalid session' } });
    authorizedRequests++;
    if (path === '/auth/web/logout') {
      logoutRequests++;
      signedIn = false;
      return route.fulfill({ json: { status: 'signed_out' } });
    }
    if (path === '/tenants') return route.fulfill({ json: { items: [{ id: 'navigation-tenant', name: 'Navigation business', role: 'receptionist', status: 'active', timezone: 'Asia/Kolkata' }] } });
    if (path === '/services' || path === '/appointment-waitlist') return route.fulfill({ json: { items: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/queue');
  await page.getByLabel('Email').fill('navigation@example.com');
  await page.getByRole('button', { name: 'Request code' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify code' }).click();
  await expect(page.getByLabel('Business', { exact: true })).toHaveValue('navigation-tenant');
  await page.getByRole('navigation', { name: 'Business navigation' }).getByRole('link', { name: 'Scheduling studio' }).click();
  await expect(page.getByLabel('Active business')).toHaveValue('navigation-tenant');
  await page.getByRole('link', { name: 'Customer view' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request code' })).toHaveCount(0);
  expect(loginRequests).toBe(1);
  expect(authorizedRequests).toBeGreaterThan(2);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes('navigation-fixture'))).toBe(false);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => logoutRequests).toBe(1);
  await expect(page.getByRole('link', { name: 'Staff queue' })).toHaveCount(0);
  await page.goto('/queue');
  await expect(page.getByRole('button', { name: 'Request code' })).toBeVisible();
  await expect(page.getByLabel('Business', { exact: true })).toHaveCount(0);
});

test('customer-only account cannot open staff workspace or load tenant data', async ({ page }) => {
  let staffReads = 0;
  const session = { session_id: 'customer-fixture', user_id: 'customer-user', expires_at: new Date(Date.now()+1800000).toISOString(), can_use_operations: false, can_use_queue: false };
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/web/session')) return route.fulfill({json:session});
    if (path.endsWith('/tenants') || path.endsWith('/schedule/queue')) staffReads++;
    if (path.endsWith('/appointment-waitlist') || path.endsWith('/appointment-waitlist/options')) return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  await expect(page.getByRole('link',{name:'For businesses',exact:true})).toHaveAttribute('href','/business');
  await expect(page.getByRole('link',{name:'Business workspace',exact:true})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Staff queue'})).toHaveCount(0);
  await page.goto('/operations');
  await expect(page.getByRole('heading',{name:'Business access required'})).toBeVisible();
  await page.goto('/queue');
  await expect(page.getByRole('heading',{name:'Business access required'})).toBeVisible();
  expect(staffReads).toBe(0);
});

test('OTP retry response prevents immediate resend', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/v1/auth/web/session', route=>route.fulfill({status:401,json:{message:'Not signed in'}}));
  await page.route('**/api/v1/auth/login', route=>{
    requests++;
    return route.fulfill({status:429,headers:{'Retry-After':'30'},json:{code:'OTP_RATE_LIMIT',message:'Verification request limit reached.'}});
  });
  await page.goto('/queue');
  await page.getByLabel('Email').fill('cooldown@example.com');
  await page.getByRole('button',{name:'Request code'}).click();
  await expect(page.getByRole('button',{name:/Request code in/})).toBeDisabled();
  await expect(page.getByText(/Try again in \d+ seconds/)).toBeVisible();
  expect(requests).toBe(1);
});


test('reception check-in uses a walk-in reserve and displays the issued token', async ({ page }) => {
  const tenant = { id: 'walk-tenant', name: 'Walk-in business', timezone: 'UTC', role: 'receptionist', status: 'active' };
  const session = { session_id: 'walk-session', user_id: 'walk-user', expires_at: new Date(Date.now()+1800000).toISOString(), can_use_operations: true, can_use_queue: true };
  const slot = { id: 'walk-slot', professional: 'Test professional', service: 'Test service', starts_at: new Date(Date.now()+3600000).toISOString(),
    available: true, allocation: 'walk_in', timezone: 'UTC' };
  let issued = false;
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (path === '/schedule/reception-walk-ins') {
      expect(request.method()).toBe('POST');
      expect(request.headers()['x-tenant-id']).toBe(tenant.id);
      expect(request.headers()['idempotency-key']).toBeTruthy();
      expect(request.postDataJSON()).toEqual({ slot_id: slot.id });
      issued = true;
      return route.fulfill({ status: 201, json: { token_number: 44, slot, status: 'checked_in' } });
    }
    const payload = {
      '/auth/web/session': session,
      '/tenants': { items: [tenant] },
      '/schedule/queue': [],
      '/schedule/reception-walk-ins/slots': issued ? [] : [slot, { ...slot, id: 'appointment', allocation: 'appointment' }],
    }[path];
    await route.fulfill(payload ? { json: payload } : { status: 404 });
  });
  await page.goto('/queue');
  await page.getByText('Check in a walk-in', { exact: true }).click();
  const reserve = page.getByLabel('Reserved walk-in time');
  await expect(reserve.locator('option')).toHaveCount(2);
  await reserve.selectOption(slot.id);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Issue walk-in token' }).click();
  await expect(page.getByText(/Token .*044.*Reserved start/)).toBeVisible();
  await expect(page.getByText('No walk-in times are available today.', { exact: false })).toBeVisible();
});


test('owner opens and pauses a service queue without changing reservations', async ({ page }) => {
  const tenant = { id:'lane-tenant', name:'Queue business', timezone:'UTC', role:'owner', status:'active' };
  const session = { session_id:'lane-browser-session', user_id:'lane-owner', expires_at:new Date(Date.now()+1800000).toISOString(), can_use_operations:true, can_use_queue:true };
  const service = { id:'lane-service', active:true, duration_min:30, name:'Consultation' };
  const lanes = [];
  await page.route('**/api/v1/**', async route => {
    const request=route.request();
    const path=new URL(request.url()).pathname.replace('/api/v1','');
    if(path==='/queue/sessions'&&request.method()==='POST'){
      expect(request.headers()['x-tenant-id']).toBe(tenant.id);
      expect(request.postDataJSON()).toEqual({service_id:service.id});
      lanes.push({id:'lane-1',service_id:service.id,business_date:'2026-12-07',status:'open',version:1});
      return route.fulfill({status:201,json:lanes[0]});
    }
    if(path==='/queue/sessions/lane-1'){
      expect(request.method()).toBe('PATCH');
      expect(request.postDataJSON()).toEqual({action:'pause',expected_version:1});
      lanes[0].status='paused';
      lanes[0].version=2;
      return route.fulfill({json:lanes[0]});
    }
    const data={
      '/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[service]},
      '/schedule/queue':[],'/queue/sessions':lanes,
    }[path];
    return route.fulfill(data?{json:data}:{status:404});
  });
  await page.goto('/queue');
  await page.getByText('Service queue sessions',{exact:true}).click();
  await page.getByLabel('Service to open').selectOption(service.id);
  await page.getByRole('button',{name:'Open queue session'}).click();
  await expect(page.getByText('Queue session opened.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Pause session'}).click();
  await expect(page.getByText('Queue session paused.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Resume session'})).toBeVisible();
  await expect(page.getByText('No matching tokens',{exact:true})).toBeVisible();
});


test('reception issues a waiting token without selecting an appointment', async ({ page }) => {
  const tenant={id:'walk-queue-tenant', name:'Reception demo', timezone:'UTC', role:'receptionist', status:'active'};
  const session={session_id:'demo-browser-reception',user_id:'demo-member',expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const service={id:'demo-svc',name:'Consultation',duration_min:30,active:true};
  const path='/queue/sessions/demo-lane/tokens';
  const tokens=[];
  await page.route('**/api/v1/**',async route=>{
    const request=route.request();
    const endpoint=new URL(request.url()).pathname.replace('/api/v1','');
    if(endpoint===path&&request.method()==='POST'){
      expect(request.headers()['x-tenant-id']).toBe(tenant.id);
      expect(request.headers()['idempotency-key']).toBeTruthy();
      expect(request.postData()).toBeNull();
      tokens.push({id:'demo-ticket',token_number:51,status:'waiting',version:1});
      return route.fulfill({status:201,json:tokens[0]});
    }
    if(endpoint===path+'/demo-ticket/cancel'){
      expect(request.postDataJSON()).toEqual({expected_version:1});
      return route.fulfill({json:{...tokens.pop(),status:'cancelled',version:2}});
    }
    if(endpoint===path+'/demo-ticket/reference'&&request.method()==='POST'){
      return route.fulfill({json:{reference:'a'.repeat(43)}});
    }
    const data={
      '/auth/web/session':session,'/tenants':{items:[tenant]},
      '/queue/sessions':[{id:'demo-lane',service_id:service.id,status:'open',version:1,business_date:'2026-12-07'}],
      '/services':{items:[service]},'/schedule/queue':[],[path]:tokens,
    }[endpoint];
    return route.fulfill(data?{json:data}:{status:404});
  });
  await page.goto('/queue');
  await page.getByText('Service queue sessions',{exact:true}).click();
  await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
  await page.getByRole('button',{name:'Issue general walk-in token'}).click();
  await expect(page.getByText('Issued waiting token WF-0051.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Preview ticket WF-0051'}).click();
  const ticket=page.getByRole('dialog',{name:'Walk-in ticket preview'});
  await expect(ticket.getByText('WF-0051',{exact:true})).toBeVisible();
  await expect(ticket.getByRole('img',{name:'QR code to check this ticket status'})).toBeVisible();
  await expect(ticket.getByRole('link',{name:'Open ticket status'})).toHaveAttribute('href',new RegExp('/ticket-status#[a-z0-9]{43}$'));
  await expect(ticket.getByRole('button',{name:/print/i})).toHaveCount(0);
  if(process.env.WINTERFELL_TICKET_PREVIEW_SCREENSHOT){
    await ticket.screenshot({path:process.env.WINTERFELL_TICKET_PREVIEW_SCREENSHOT,animations:'disabled'});
  }
  await ticket.getByRole('button',{name:'Close preview'}).click();
  await expect(ticket).toHaveCount(0);
  const cancel=page.getByRole('button',{name:'Cancel WF-0051'});
  await cancel.click();
  const review=page.getByRole('dialog',{name:'Cancel waiting ticket WF-0051?'});
  const keep=review.getByRole('button',{name:'Keep ticket',exact:true});
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(cancel).toBeFocused();
  expect(tokens.map(token=>token.id)).toEqual(['demo-ticket']);
  await cancel.click();
  await review.getByRole('button',{name:'Cancel ticket',exact:true}).click();
  await expect(page.getByText('No waiting tokens.',{exact:true})).toBeVisible();
});

test('reception calls the oldest general walk-in using an assigned counter and reserve', async ({ page }) => {
  const tenant={id:'dispatch-tenant',name:'Maple Studio · Demo',timezone:'Asia/Kolkata',role:'receptionist',status:'active'};
  const session={session_id:'demo-dispatch',user_id:'demo-operator',expires_at:new Date(Date.now()+3600000).toISOString(),can_use_operations:true,can_use_queue:true};
  const service={id:'dispatch-service',name:'Consultation',active:true,duration_min:30};
  const slot={id:'walk-in-1430',professional:'A. Mehta',service:service.name,starts_at:'2026-12-08T09:00:00Z',
    estimated_finish:'2026-12-08T09:30:00Z',allocation:'walk_in',timezone:tenant.timezone};
  const counter={id:'front-counter',name:'Counter 1'};
  const lane={id:'live-service',service_id:service.id,status:'open',version:1,business_date:'2026-12-08'};
  const path='/queue/sessions/'+lane.id;
  const tokens=[{id:'walk-61',token_number:61,status:'waiting',version:1},{id:'walk-62',token_number:62,status:'waiting',version:1}];
  const board=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(endpoint===path+'/call-next'){
      expect(req.method()).toBe('POST');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.headers()['idempotency-key']).toBeTruthy();
      expect(req.postDataJSON()).toEqual({counter_id:counter.id,slot_id:slot.id,expected_token_id:tokens[0].id,expected_version:1});
      board.push({id:'called-61',token_number:tokens.shift().token_number,counter_id:counter.id,status:'checked_in',slot,version:1,ahead:0});
      return route.fulfill({status:201,json:board[0]});
    }
    const payload={'/auth/web/session':session,'/tenants':{items:[tenant]},'/queue/sessions':[lane],
      '/services':{items:[service]},'/schedule/queue':board,[path+'/tokens']:tokens,
      [path+'/dispatch-options']:{counters:[counter],slots:[slot],timezone:tenant.timezone}}[endpoint];
    return route.fulfill(payload?{json:payload}:{status:404});
  });
  await page.goto('/queue');
  await page.getByText('Service queue sessions',{exact:true}).click();
  await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
  await page.getByRole('button',{name:'Find available counters'}).click();
  await page.getByLabel('Assigned counter').selectOption(counter.id);
  await page.getByRole('combobox',{name:'Walk-in reserve',exact:true}).selectOption(slot.id);
  const call=page.getByRole('button',{name:'Call next: WF-0061'});
  await expect(call).toBeEnabled();
  if(process.env.SMARTQUEUE_DISPATCH_SCREENSHOT){
    await call.scrollIntoViewIfNeeded();
    await page.screenshot({path:process.env.SMARTQUEUE_DISPATCH_SCREENSHOT,fullPage:true});
  }
  await call.click();
  await expect(page.getByText('WF-0061 called to Counter 1.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Start service'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Cancel WF-0062'})).toBeVisible();
});

test('counter operator sees only assigned stations and serves a called token', async ({page})=>{
  const tenant={id:'station-tenant',name:'Maple Studio (demo)',status:'active',timezone:'Asia/Kolkata',role:'counter_staff'};
  const session={user_id:'station-user',session_id:'station-web',expires_at:new Date(Date.now()+3600000).toISOString(),
    can_use_operations:false,can_use_queue:true};
  const live={id:'station-booking',number:71,status:'checked_in',version:1,starts_at:new Date(Date.now()-120000).toISOString()};
  const rows=[{id:'station-one',name:'Counter 1',service:'Consultation',session_id:'station-lane',session_status:'open',
    waiting:3,next_token:{id:'ticket-72',number:72,version:1},active:live},
    {id:'station-two',name:'Counter 2',service:'Follow-up',session_id:null,session_status:null,
      waiting:0,next_token:null,active:null}];
  let broadReads=0;
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/schedule/queue'||path==='/queue/sessions'||path==='/services')broadReads++;
    if(path==='/schedule/reception-bookings/'+live.id){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.postDataJSON()).toEqual({action:live.status==='checked_in'?'start':'complete',expected_version:live.version});
      if(live.status==='checked_in'){live.status='serving';live.version++;}
      else rows[0].active=null;
      return route.fulfill({json:{}});
    }
    const result={'/auth/web/session':session,'/tenants':{items:[tenant]},'/queue/my-counters':rows}[path];
    return route.fulfill(result?{json:result}:{status:404});
  });
  await page.goto('/queue');
  await expect(page.getByRole('heading',{name:'Your counters'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Counter 1'})).toBeVisible();
  await expect(page.getByText('3 waiting · Queue open')).toBeVisible();
  await expect(page.getByRole('link',{name:'Scheduling studio'})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Reservations & tokens'})).toHaveCount(0);
  if(process.env.SMARTQUEUE_STATION_SCREENSHOT){
    await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    await page.screenshot({path:process.env.SMARTQUEUE_STATION_SCREENSHOT,fullPage:true});
  }
  await page.getByRole('button',{name:'Start service'}).click();
  await expect(page.getByText('WF-0071 is now being served.')).toBeVisible();
  await page.getByRole('button',{name:'Complete service'}).click();
  await expect(page.getByText('WF-0071 completed.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Find walk-in reserves'})).toBeVisible();
  expect(broadReads).toBe(0);
});

test('reception puts a missed caller at the back without issuing a new number', async ({page})=>{
  const tenant={id:'recovery-tenant',name:'Maple Studio (demo)',timezone:'Asia/Kolkata',status:'active',role:'receptionist'};
  const session={session_id:'recovery-web',user_id:'reception',expires_at:new Date(Date.now()+3600000).toISOString(),
    can_use_operations:true,can_use_queue:true};
  const service={id:'walk-service',name:'Consultation',active:true};
  const lane={id:'recovery-lane',service_id:service.id,status:'open',version:1,business_date:'2026-12-07'};
  const path='/queue/sessions/'+lane.id;
  const waiting=[{id:'next-ticket',token_number:82,status:'waiting',version:1}];
  const parked=[{id:'missed',token_number:81,status:'skipped',version:3},{id:'second-missed',token_number:83,status:'skipped',version:4,rejoin_block:'window_expired'}];
  let closeWrites=0;
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    const endpoint=new URL(req.url()).pathname.replace('/api/v1','');
    if(endpoint===path+'/tokens/second-missed/close-missed'){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.postDataJSON()).toEqual({expected_version:4});
      closeWrites++;
      return route.fulfill({json:{...parked.pop(),status:'cancelled',version:5}});
    }
    if(endpoint===path+'/tokens/missed/rejoin'){
      expect(req.method()).toBe('PATCH');
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
      expect(req.postDataJSON()).toEqual({expected_version:3});
      const rejoined={...parked.shift(),status:'waiting',version:4};
      waiting.push(rejoined);
      return route.fulfill({json:rejoined});
    }
    const payload={'/auth/web/session':session,'/tenants':{items:[tenant]},'/queue/sessions':[lane],
      '/services':{items:[service]},'/schedule/queue':[],[path+'/tokens']:waiting,[path+'/skipped-tokens']:parked}[endpoint];
    return route.fulfill(payload?{json:payload}:{status:404});
  });
  await page.goto('/queue');
  await page.getByText('Service queue sessions',{exact:true}).click();
  await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
  await page.getByRole('button',{name:'Find missed calls'}).click();
  const rejoin=page.getByRole('button',{name:'Rejoin WF-0081 at back'});
  await expect(rejoin).toBeVisible();
  if(process.env.SMARTQUEUE_REJOIN_SCREENSHOT){
    await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    await page.locator("details").filter({has:rejoin}).last()
      .screenshot({path:process.env.SMARTQUEUE_REJOIN_SCREENSHOT});
  }
  await rejoin.click();
  await expect(page.getByText('WF-0081 rejoined at the back of the queue.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Cancel WF-0082'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Cancel WF-0081'})).toBeVisible();

  await expect(page.getByText('The rejoin window ended')).toBeVisible();
  await expect(page.getByRole('button',{name:'Rejoin WF-0083 at back'})).toBeDisabled();
  const close=page.getByRole('button',{name:'Close missed ticket WF-0083'});
  await expect(close).toBeVisible();
  if(process.env.SMARTQUEUE_MISSED_CLOSE_SCREENSHOT){
    await expect(page.getByRole('button',{name:'Skip intro'})).toBeHidden({timeout:10000});
    await page.locator("details").filter({has:close}).last()
      .screenshot({path:process.env.SMARTQUEUE_MISSED_CLOSE_SCREENSHOT});
  }
  await close.click();
  const review=page.getByRole('dialog',{name:'Close missed ticket WF-0083?'});
  const keep=review.getByRole('button',{name:'Keep ticket',exact:true});
  await expect(keep).toBeFocused();
  await keep.press('Enter');
  await expect(review).toHaveCount(0);
  await expect(close).toBeFocused();
  expect(closeWrites).toBe(0);
  await close.click();
  await review.getByRole('button',{name:'Close ticket',exact:true}).click();
  await expect(page.getByText('Missed ticket WF-0083 closed.')).toBeVisible();
  expect(closeWrites).toBe(1);
  await expect(page.getByRole('button',{name:'Cancel WF-0083'})).toHaveCount(0);
  await expect(page.getByText('No missed tickets.')).toBeVisible();
});
