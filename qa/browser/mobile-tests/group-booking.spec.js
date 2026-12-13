import { expect, test } from '@playwright/test';

function fixtureSlot(id, service, professional, start, finish, upper) {
  return {
    id,
    tenant_id: 'mobile-group-test-business',
    service_id: id + '-service',
    professional_id: id + '-professional',
    business: 'Fixture Studio',
    category: 'General',
    timezone: 'UTC',
    branch_name: 'Fixture Branch',
    service,
    professional,
    specialty: 'Fixture',
    starts_at: start,
    ends_at: upper,
    estimated_start: start,
    estimated_finish: finish,
    upper_finish: upper,
    duration_min: 25,
    buffer_min: 5,
    allocation: 'appointment',
    available: true,
    published: true,
  };
}

test.use({reducedMotion:"reduce"});

for (const width of [320, 390]) test('Expo web reviews two attendees and recovers a private receipt at '+width, async ({ page },testInfo) => {
  await page.setViewportSize({width,height:844});
  await page.clock.install({time:new Date()});
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const at = time => day + 'T' + time + ':00Z';
  const slots = [
    fixtureSlot('first', 'Intake', 'First professional', at('08:00'), at('08:25'), at('08:30')),
    fixtureSlot('second', 'Follow-up', 'Second professional', at('08:00'), at('08:25'), at('08:30')),
  ];
  const dependent = { id: 'fixture-dependent', name: 'Fixture Dependent' };
  const preview = { slots, estimated_finish: at('08:25'), upper_finish: at('08:30'), deadline: at('08:27'), risk: 'tight' };
  const items = slots.map((slot, index) => ({
    id: 'booking-' + index, token_number: 53 + index, slot, version: 1, source: 'self', status: 'confirmed',
    dependent: index ? dependent : null, deadline: preview.deadline, risk: preview.risk,
  }));
  const receipt = { ...preview, id: 'receipt-1', items };
  const session = {
    access_token: 'fixture-group-owner',
    user_id: 'fixture-user',
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  };
  const submissions = [];
  let reviewed,reviewReads=0;
  let releasePreview,releaseLate;
  const latePreview=new Promise(resolve=>{releaseLate=resolve;});
  const previewReady=new Promise(resolve=>{releasePreview=resolve;});
  let committed = false;
  let receiptReads = 0;
  const privateHeader = 'Bearer ' + session.access_token;
  await page.route('**/api/v1/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const respond = (json, status = 200) => route.fulfill({ json, status });
    switch (url.pathname) {
      case '/api/v1/auth/login':
        return respond({ challenge_id: 'fake-mobile-challenge' });
      case '/api/v1/auth/verify-otp':
        return respond(session);
      case '/api/v1/schedule/catalog':
        return respond(url.searchParams.get('one_per_business') ? [slots[0]] : slots);
      case '/api/v1/account/dependents':
        return respond({ items: [dependent] });
      case '/api/v1/schedule/bookings':
        return respond(committed ? items : []);
      case '/api/v1/schedule/booking-groups/preview':
        expect(req.headers().authorization).toBe(privateHeader);
        reviewed = req.postDataJSON();
        if(++reviewReads===1)return respond({...preview,slots:[slots[0]]});
        if(reviewReads===2){await latePreview;return respond(preview);}
        await previewReady;
        return respond(preview);
      case '/api/v1/schedule/booking-groups':
        expect(req.headers().authorization).toBe(privateHeader);
        if (req.method() === 'GET') {
          receiptReads++;
          return respond(committed ? [receipt] : []);
        }
        submissions.push({ key: req.headers()['idempotency-key'], body: req.postDataJSON() });
        if (!committed) {
          committed = true;
          return route.abort('failed');
        }
        if (submissions.length === 2) return respond({...receipt, items:items.slice(0,1)}, 201);
        if (submissions.length === 3) return respond({...receipt, items:[items[0], {...items[1], dependent:null}]}, 201);
        return respond(receipt, 201);
      case '/api/v1/account/favorites':
        return respond([]);
      case '/api/v1/schedule/reschedule-proposals':
        return respond([]);
      default:
        return respond({ items: [] });
    }
  });

  await page.goto('/');
  await page.getByRole('tab', { name: 'Profile' }).click();
  await page.getByLabel('Email', { exact: true }).fill('fixture@example.invalid');
  await page.getByRole('button', { name: 'Request code' }).click();
  await page.getByLabel('Six-digit verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Explore' }).click();
  await page.getByRole('button', { name: 'Explore availability' }).click();
  await page.getByRole('button', { name: 'Start group booking' }).click();
  await page.getByRole('button', { name: /First professional · Intake/ }).click();
  await page.getByRole('button', { name: 'Add Intake to group' }).click();
  await expect(page.getByRole('button', { name: 'Review group availability' })).toBeDisabled();
  const update=page.getByRole('button',{name:'Update group attendee',exact:true});
  const removeSelf=page.getByRole('button',{name:/Remove Intake for Myself/});
  const removeDependent=page.getByRole('button',{name:/Remove Intake for Fixture Dependent/});
  await expect(page.getByText('This time is already in the group for Myself.',{exact:true})).toBeVisible();
  await expect(update).toHaveCount(0);
  await page.getByRole('radio',{name:dependent.name}).click();
  await expect(removeSelf).toBeVisible();
  await expect(removeDependent).toHaveCount(0);
  await expect(page.getByText(/Change the group attendee to Fixture Dependent/)).toBeVisible();
  await page.addStyleTag({content:'[role="button"] > * { font-size:26px !important }'});
  await update.focus();
  const updateBox=await update.boundingBox();
  expect(updateBox.height).toBeGreaterThanOrEqual(44);
  expect(updateBox.x).toBeGreaterThanOrEqual(0);
  expect(updateBox.x+updateBox.width).toBeLessThanOrEqual(width+1);
  expect(await update.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  await page.keyboard.press('Enter');
  await expect(removeDependent).toBeVisible();
  await expect(removeSelf).toHaveCount(0);
  await expect(page.getByText('1 of 5 appointments added',{exact:true})).toBeVisible();
  await expect(update).toHaveCount(0);
  await page.getByRole('radio',{name:'Myself',exact:true}).click();
  await update.press('Enter');
  await expect(removeSelf).toBeVisible();
  await expect(removeDependent).toHaveCount(0);
  expect(reviewed).toBeUndefined();
  expect(submissions).toEqual([]);
  await page.getByRole('button', { name: /Second professional · Follow-up/ }).click();
  await page.getByRole('radio', { name: dependent.name }).click();
  await page.getByRole('button', { name: 'Add Follow-up to group' }).click();
  await page.getByRole('button', { name: 'Set group finish-by time' }).click();
  await expect(page.getByLabel('Group finish-by date')).toHaveValue(day);
  await page.getByLabel('Group finish-by time').fill('07:59');
  await expect(page.getByRole('button', { name: 'Review group availability' })).toBeDisabled();
  await page.getByLabel('Group finish-by time').fill('08:27');
  await page.addStyleTag({content:'[role="button"] > * { font-size:26px !important }'});
  const review=page.getByRole('button', { name: 'Review group availability' });
  await review.focus();
  await page.keyboard.press('Enter');
  const unverifiable=page.getByRole('alert').filter({hasText:'Could not verify the group availability.'});
  await expect(unverifiable).toBeVisible();
  await expect(page.getByText('2 of 5 appointments added',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Group availability review'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Confirm all appointments'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Accept estimated deadline risk'})).toHaveCount(0);
  expect(submissions).toHaveLength(0);
  const failedBody = reviewed;
  await review.focus();
  await page.keyboard.press('Enter');
  await expect.poll(()=>reviewReads).toBe(2);
  await page.clock.fastForward(13_000);
  await expect(page.getByRole('alert').filter({hasText:'Group availability is taking too long.'})).toBeVisible();
  await expect(review).toBeEnabled();
  await expect(page.getByText('2 of 5 appointments added',{exact:true})).toBeVisible();
  await expect(page.getByLabel('Group finish-by time')).toHaveValue('08:27');
  await expect(page.getByRole('button',{name:'Confirm all appointments'})).toHaveCount(0);
  expect(submissions).toHaveLength(0);
  await review.press('Enter');
  try {
    await expect.poll(()=>reviewReads).toBe(3);
    releaseLate();
    expect(reviewed).toEqual(failedBody);
    await expect.poll(()=>reviewed?.items?.length).toBe(2);
    await expect(page.getByRole('heading',{name:'Group availability review'})).toHaveCount(0);
    expect(submissions).toHaveLength(0);
  } finally {releasePreview();}
  const heading=page.getByRole('heading',{name:'Group availability review'});
  await expect(heading).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button',{name:'Accept estimated deadline risk'})).toBeFocused();
  await expect(page.getByText(/Estimated group finish/)).toBeVisible();
  expect(submissions).toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(reviewed).toMatchObject({
    items: [{ slot_id: 'first', dependent_id: null }, { slot_id: 'second', dependent_id: dependent.id }],
    deadline: new Date(preview.deadline).toISOString(),
    accept_risk: false,
  });
  await expect(page.getByRole('button', { name: 'Confirm all appointments' })).toBeDisabled();
  await page.getByRole('button', { name: 'Accept estimated deadline risk' }).click();
  await page.getByRole('button', { name: 'Confirm all appointments' }).click();
  const retry = page.getByRole('button', { name: 'Retry group confirmation' });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review group availability' })).toBeDisabled();
  for (const count of [2,3]) {
    await retry.click();
    await expect.poll(()=>submissions.length).toBe(count);
    await expect(page.getByRole('alert').filter({hasText:"We couldn't confirm the result"})).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Group booking confirmed' })).toHaveCount(0);
    await expect(page.getByText('WF-0053 · confirmed', { exact:true })).toHaveCount(0);
    await expect(retry).toBeEnabled();
    if (width===390 && count===2) {
      await retry.evaluate(node=>node.scrollIntoView({block:'center'}));
      const retryBox=await retry.boundingBox();
      const noteBox=await page.getByRole('alert').filter({hasText:"We couldn't confirm the result"}).boundingBox();
      expect(retryBox.y+retryBox.height).toBeLessThanOrEqual(noteBox.y);
      const x=Math.max(0,Math.min(retryBox.x,noteBox.x)-8);
      const y=Math.max(0,retryBox.y-8);
      await page.screenshot({path:testInfo.outputPath('mobile-group-receipt-retry.png'),animations:'disabled',
        clip:{x,y,width:Math.min(width-x,Math.max(retryBox.x+retryBox.width,noteBox.x+noteBox.width)-x+8),
          height:Math.min(844-y,noteBox.y+noteBox.height-y+8)}});
    }
  }
  await retry.click();
  await expect(page.getByRole('heading', { name: 'Group booking confirmed' })).toBeVisible();
  expect(submissions).toHaveLength(4);
  expect(submissions[0].key).toBeTruthy();
  expect(submissions[0].body).toEqual({ ...reviewed, accept_risk: true });
  for (const repeat of submissions.slice(1)) expect(repeat).toEqual(submissions[0]);

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('tab', { name: 'My Token' }).click();
  await page.getByRole('button', { name: 'View receipt for Fixture Studio · WF-0053' }).click();
  await expect(page.getByText('Follow-up · Fixture Dependent', { exact: true })).toBeVisible();
  await expect(page.getByText('WF-0054 · confirmed', { exact: true })).toBeVisible();
  expect(receiptReads).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Change appointment time' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(2);
});

for(const width of [320,390])test(`${width}px Start group booking focuses the empty draft without reserving a time`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const slot=fixtureSlot("start","Consultation","Sample professional","2026-12-12T08:00:00Z","2026-12-12T08:25:00Z","2026-12-12T08:30:00Z");
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{
      access_token:"synthetic-group-focus-token",user_id:"fixture-account",expires_at:"2026-12-11T10:00:00Z",
    }});
    if(req.method()!=="GET")writes.push(path);
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(path.endsWith("/account/dependents"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("group@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const dialog=page.getByRole("dialog");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const start=dialog.getByRole("button",{name:"Start group booking",exact:true});
  await start.press("Enter");
  const group=dialog.getByRole("heading",{name:"Group booking",exact:true});
  await expect(group).toBeFocused();
  await expect(group).toBeInViewport();
  await expect(group).toHaveCSS("font-size","26px");
  await expect(dialog.getByRole("button",{name:"Add selected appointment",exact:true})).toBeDisabled();
  await expect(dialog.getByRole("button",{name:"Review group availability",exact:true})).toBeDisabled();
  await expect(dialog.getByRole("button",{name:"Confirm all appointments",exact:true})).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:/Sample professional · Consultation/})).toHaveAttribute("aria-pressed","false");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual([]);
});
