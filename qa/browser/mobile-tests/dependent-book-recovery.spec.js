import { expect, test } from '@playwright/test';

for(const width of [320,390])test('Dependent booking rechecks attendee before another deliberate write at '+width,async({page},info)=>{
  await page.setViewportSize({width,height:810});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const start=day+'T08:00:00Z',finish=day+'T08:30:00Z';
  const slot={id:'recovery-slot',tenant_id:'recovery-tenant',service_id:'fixture-service',professional_id:'fixture-prof',
    business:'Fixture Studio',category:'salon',timezone:'UTC',branch_name:'Fixture Branch',service:'Consultation',
    professional:'Fixture professional',specialty:'Synthetic',starts_at:start,ends_at:finish,estimated_start:start,
    estimated_finish:finish,upper_finish:finish,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true};
  const dependent={id:'archived-dependent',name:'Synthetic dependent'};
  const session={access_token:'fixture-owner',user_id:'fixture-user',expires_at:new Date(Date.now()+3600000).toISOString()};
  const writes=[];
  const keys=[];
  let reads=0,release,attendeePicker=false;
  const pending=new Promise(resolve=>{release=resolve;});
  let historyChecks=0,checkHistory=false,settleHistory;
  const historyPending=new Promise(resolve=>{settleHistory=resolve;});
  let releaseBooking,finishLateResponse;
  const stalledBooking=new Promise(resolve=>{releaseBooking=resolve;});
  const lateResponseFinished=new Promise(resolve=>{finishLateResponse=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request();
    switch(new URL(req.url()).pathname){
      case '/api/v1/auth/login':return route.fulfill({json:{challenge_id:'fixture-login'}});
      case '/api/v1/auth/verify-otp':return route.fulfill({json:session});
      case '/api/v1/schedule/catalog':return route.fulfill({json:[slot]});
      case '/api/v1/account/dependents':
        if(!attendeePicker)return route.fulfill({json:{items:[dependent]}});
        reads++;
        if(reads===1)return route.fulfill({json:{items:[dependent]}});
        if(reads===2)return route.fulfill({status:503,json:{message:'Dependent lookup is temporarily unavailable.'}});
        await pending;
        return route.fulfill({json:{items:[]}});
      case '/api/v1/schedule/bookings':
        if(req.method()==='GET'){
          if(!checkHistory)return route.fulfill({json:[]});
          historyChecks++;
          return route.fulfill(await historyPending);
        }
        writes.push(req.postDataJSON());keys.push(req.headers()['idempotency-key']);
        if(writes.length===1)return route.fulfill({status:404,json:{message:'Dependent no longer available.'}});
        const receipt={id:'synthetic-booking',slot,status:'confirmed',token_number:1,version:1,source:'self',deadline:null};
        if(writes.length===2)return route.fulfill({status:201,json:{...receipt,slot:{...slot,id:'different-slot'}}});
        if(writes.length===3){
          await stalledBooking;
          try{await route.fulfill({status:201,json:receipt});}
          catch(error){if(!/cancel|not found|abort|invalid interception/i.test(String(error)))throw error;}
          finally{finishLateResponse();}
          return;
        }
        return route.fulfill({status:201,json:receipt});
      case '/api/v1/account/favorites':return route.fulfill({json:[]});
      default:return route.fulfill({json:{items:[]}});
    }
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Profile'}).click();
  await page.getByLabel('Email',{exact:true}).fill('synthetic@example.test');
  await page.getByRole('button',{name:'Request code'}).click();
  await page.getByLabel('Six-digit verification code').fill('123456');
  await page.getByRole('button',{name:'Verify',exact:true}).click();
  await expect(page.getByText('Signed in',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Explore'}).click();
  attendeePicker=true;
  await page.getByRole('button',{name:'Explore availability'}).click();
  await page.getByRole('button',{name:/Fixture professional · Consultation/}).click();
  await page.getByRole('radio',{name:dependent.name}).click();
  const confirm=page.getByRole('button',{name:'Confirm appointment',exact:true});
  await confirm.click();
  const retry=page.getByRole('button',{name:'Retry profiles',exact:true});
  await expect(retry).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.addStyleTag({content:'[role="button"] > *, [role="radio"] > * { font-size:26px !important }'});
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  try{
    await page.keyboard.press('Enter');
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute('aria-busy','true');
    await expect(page.getByText('Checking attendee profiles.',{exact:true})).toBeVisible();
    await expect(confirm).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads).toBe(3);
  }finally{release();}
  await expect(page.getByText(/That profile is unavailable/)).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(confirm).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(writes[0].dependent_id).toBe(dependent.id);
  const chooseAnother=page.getByRole('button',{name:'Choose another attendee',exact:true});
  const myself=page.getByRole('radio',{name:'Myself',exact:true});
  await page.keyboard.press('Tab');
  await expect(chooseAnother).toBeFocused({timeout:2500});
  await expect(chooseAnother).toBeInViewport();
  expect((await chooseAnother.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Enter');
  await expect(myself).toBeFocused();
  await expect(myself).toBeInViewport();
  await expect(myself).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  expect(writes).toHaveLength(1);
  expect(reads).toBe(3);
  await myself.click();
  await expect(confirm).toBeEnabled();
  expect(writes).toHaveLength(1);
  await confirm.click();
  const booked=page.getByText('Appointment confirmed. See My Token for details.',{exact:true});
  const follow=page.getByRole('button',{name:'Retry same booking request'});
  await expect(follow).toBeVisible();
  await expect(booked).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1].dependent_id??null).toBeNull();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(follow).toBeVisible();
  expect(writes).toHaveLength(2);

  const check=page.getByRole('button',{name:'Check My Token',exact:true});
  await expect(page.getByText(/Checking My Token does not repeat the booking/)).toBeVisible();
  await check.focus();
  const checkBox=await check.boundingBox();
  expect(checkBox.height).toBeGreaterThanOrEqual(44);
  expect(checkBox.x).toBeGreaterThanOrEqual(0);
  expect(checkBox.x+checkBox.width).toBeLessThanOrEqual(width+1);
  checkHistory=true;
  try{
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab',{name:'My Token',exact:true})).toHaveAttribute('aria-selected','true');
    await expect(page.getByText('Checking your appointments.',{exact:true})).toBeVisible();
    await expect(page.getByText('No appointments booked yet.',{exact:true})).toHaveCount(0);
    await expect.poll(()=>historyChecks).toBe(1);
    expect(writes).toHaveLength(2);
  }finally{
    checkHistory=false;
    settleHistory(width===320?{json:[]}:{status:503,json:{}});
  }
  if(width===320)await expect(page.getByText('No appointments booked yet.',{exact:true})).toBeVisible();
  else await expect(page.getByRole('alert').filter({hasText:'Could not refresh appointments.'})).toBeVisible();
  await page.getByRole('tab',{name:'Explore',exact:true}).press('Enter');
  await expect(follow).toBeVisible();
  await expect(booked).toHaveCount(0);
  expect(writes).toHaveLength(2);
  await follow.focus();
  await expect(follow).toBeFocused();
  expect((await follow.boundingBox()).height).toBeGreaterThanOrEqual(44);
  try{
    await page.keyboard.press('Enter');
    await expect.poll(()=>writes.length).toBe(3);
    await expect(page.getByRole('button',{name:'Checking booking…'})).toBeDisabled();
    await page.clock.fastForward(12_001);
    await expect(follow).toBeEnabled();
    await expect(booked).toHaveCount(0);
  }finally{releaseBooking();}
  await lateResponseFinished;
  await expect(follow).toBeVisible();
  await expect(booked).toHaveCount(0);
  expect(writes).toHaveLength(3);
  expect(writes[2]).toEqual(writes[1]);
  expect(keys[2]).toBeTruthy();
  expect(keys[2]).toBe(keys[1]);
  // The delayed success cannot confirm the appointment; only an explicit retry may.
  await follow.focus();
  await page.keyboard.press('Enter');
  await expect(booked).toBeVisible();
  await expect(booked).toBeInViewport();
  await expect(booked).toBeFocused();
  expect(writes).toHaveLength(4);
  expect(writes[3]).toEqual(writes[1]);
  expect(keys[3]).toBe(keys[1]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await booked.locator('..').screenshot({path:info.outputPath('verified-booking-synthetic.png'),animations:'disabled'});
  await page.getByRole('button',{name:'View My Token'}).click();
  await expect(page.getByRole('tab',{name:'My Token'})).toHaveAttribute('aria-selected','true');
  expect(writes).toHaveLength(4);
});
