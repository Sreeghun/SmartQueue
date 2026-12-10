import { expect, test } from '@playwright/test';

for(const width of [320,390])test('Dependent booking rechecks attendee before another deliberate write at '+width,async({page})=>{
  await page.setViewportSize({width,height:810});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const start=day+'T08:00:00Z',finish=day+'T08:30:00Z';
  const slot={id:'recovery-slot',tenant_id:'recovery-tenant',service_id:'fixture-service',professional_id:'fixture-prof',
    business:'Fixture Studio',category:'salon',timezone:'UTC',branch_name:'Fixture Branch',service:'Consultation',
    professional:'Fixture professional',specialty:'Synthetic',starts_at:start,ends_at:finish,estimated_start:start,
    estimated_finish:finish,upper_finish:finish,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true};
  const dependent={id:'archived-dependent',name:'Synthetic dependent'};
  const session={access_token:'fixture-owner',user_id:'fixture-user',expires_at:new Date(Date.now()+3600000).toISOString()};
  const writes=[];
  let reads=0,release,attendeePicker=false;
  const pending=new Promise(resolve=>{release=resolve;});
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
        if(req.method()==='GET')return route.fulfill({json:[]});
        writes.push(req.postDataJSON());
        if(writes.length===1)return route.fulfill({status:404,json:{message:'Dependent no longer available.'}});
        return route.fulfill({status:201,json:{id:'synthetic-booking',slot,status:'confirmed',token_number:1,version:1}});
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
  await page.getByRole('radio',{name:'Myself'}).click();
  await expect(confirm).toBeEnabled();
  expect(writes).toHaveLength(1);
  await confirm.click();
  await expect(page.getByText('Appointment confirmed. See My Token for details.',{exact:true})).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1].dependent_id??null).toBeNull();
});
