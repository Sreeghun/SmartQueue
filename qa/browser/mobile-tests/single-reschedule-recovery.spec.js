import {expect,test} from '@playwright/test';

for(const width of [320,390])test('Single move rejects wrong-date responses and recovers explicitly at '+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const wrongDay=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  const slot=(id,professional,date,hour)=>{
    const starts=date+'T'+hour+':00:00Z',ends=date+'T'+hour+':30:00Z';
    return {id,tenant_id:'fixture-tenant',service_id:'fixture-service',professional_id:id+'-professional',
      business:'Fixture Studio',category:'salon',timezone:'UTC',branch_name:'North Fixture Branch',service:'Consultation',
      professional,specialty:'Synthetic',starts_at:starts,ends_at:ends,estimated_start:starts,estimated_finish:ends,
      upper_finish:ends,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true};
  };
  const original=slot('original','Booked professional',day,'08');
  const wrong=slot('wrong','Wrong date professional',wrongDay,'09');
  const claimed=slot('claimed','Already claimed professional',day,'09');
  const fresh=slot('fresh','Fresh professional',day,'10');
  const booking={id:'original-booking',slot:original,status:'confirmed',source:'self',token_number:17,version:3};
  const session={access_token:'fixture-user-token',user_id:'fixture-user',expires_at:new Date(Date.now()+3600000).toISOString()};
  const writes=[],keys=[];
  const moved={...booking,id:'replacement-booking',token_number:18,version:1,slot:fresh,deadline:null};
  let committed=false;
  let reads=0,release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    switch(url.pathname){
      case '/api/v1/auth/login':return route.fulfill({json:{challenge_id:'fixture-login'}});
      case '/api/v1/auth/verify-otp':return route.fulfill({json:session});
      case '/api/v1/schedule/bookings':return route.fulfill({json:[committed?moved:booking]});
      case '/api/v1/schedule/catalog':
        if(!url.searchParams.has('day'))return route.fulfill({json:[]});
        expect(url.searchParams.get('day')).toBe(day);
        reads++;
        if(reads===1)return route.fulfill({json:[wrong]});
        if(reads===2){await pending;return route.fulfill({json:[claimed]});}
        return route.fulfill({json:[fresh]});
      case '/api/v1/schedule/bookings/original-booking/reschedule':
        writes.push(req.postDataJSON());
        keys.push(req.headers()['idempotency-key']);
        if(writes.length===1)return route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'This slot is no longer available.'}});
        if(writes.length===2)return route.fulfill({status:201,json:{...moved,slot:wrong}});
        committed=true;
        return route.fulfill({status:201,json:moved});
      case '/api/v1/schedule/booking-groups':return route.fulfill({json:[]});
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
  await page.getByRole('tab',{name:'My Token'}).click();
  const begin=page.getByRole('button',{name:'Change appointment time',exact:true});
  await begin.click();
  const confirm=page.getByRole('button',{name:'Confirm new time',exact:true});
  const retry=page.getByRole('button',{name:'Retry availability',exact:true});
  await expect(page.getByRole('button',{name:/Wrong date professional/})).toHaveCount(0);
  await expect(page.getByText('Could not load available times. Try again.',{exact:true})).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.addStyleTag({content:'[role="button"] > * { font-size:26px !important }'});
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  try{
    await page.keyboard.press('Enter');
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute('aria-busy','true');
    await expect(confirm).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads).toBe(2);
  }finally{release();}
  await page.getByRole('button',{name:/Already claimed professional/}).click();
  expect(writes).toEqual([]);
  await confirm.click();
  await expect(page.getByText(/Your original appointment is still booked/)).toBeVisible();
  await expect(page.getByRole('button',{name:/Already claimed professional/})).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  expect(writes).toEqual([{slot_id:claimed.id,expected_version:booking.version,accept_risk:false}]);
  await retry.click();
  await expect(page.getByRole('button',{name:/Fresh professional/})).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.getByRole('button',{name:'Close rescheduling',exact:true}).click();
  await expect(begin).toBeVisible();
  await expect(page.getByRole('heading',{name:'Upcoming appointments (1)',exact:true})).toBeVisible();
  await begin.click();
  await expect(page.getByText(/^Current booking WF-0017:/)).toBeVisible();
  const freshButton=page.getByRole('button',{name:/Fresh professional/});
  await freshButton.press('Enter');
  await confirm.press('Enter');
  await expect(page.getByRole('alert').filter({hasText:'Could not confirm the appointment change.'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Change appointment time',exact:true})).toBeVisible();
  await expect(page.getByText(/Appointment changed. Your new reference/)).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Next date',exact:true})).toBeDisabled();
  await expect(freshButton).toBeDisabled();
  expect(writes).toHaveLength(2);
  const replay=page.getByRole('button',{name:'Retry same change',exact:true});
  await replay.focus();
  const box=await replay.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Appointment changed. Your new reference is WF-0018.',{exact:true})).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toHaveLength(3);
  expect(writes[2]).toEqual(writes[1]);
  expect(keys[1]).toBeTruthy();
  expect(keys[2]).toBe(keys[1]);
});
