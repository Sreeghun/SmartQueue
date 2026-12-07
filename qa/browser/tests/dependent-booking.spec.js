import {expect,test} from '@playwright/test';

test('dependent booking requires explicit selection and keeps the attendee on the booking',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const session={session_id:'dependent-session',user_id:'dependent-user',
    expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:false,can_use_queue:false};
  const dependent={id:'dependent-one',name:'Casey Example'};
  const base={tenant_id:'attendee-tenant',service_id:'service-one',business:'Sample Salon',
    category:'salon',timezone:'UTC',professional:'Test stylist',specialty:'Hair',service:'Haircut',
    duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true};
  function makeSlot(id,hour){
    const starts=day+'T'+hour+':00:00Z', ends=day+'T'+hour+':30:00Z';
    return {...base,id,starts_at:starts,ends_at:ends,estimated_start:starts,estimated_finish:ends,upper_finish:ends};
  }
  const slots=[makeSlot('morning','10'),makeSlot('later','11')], bookings=[], writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request();
    const path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/account/dependents'){
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      return route.fulfill({json:{items:[dependent]}});
    }
    if(path==='/schedule/catalog')return route.fulfill({
      json:slots.filter(slot=>!bookings.some(booking=>booking.slot.id===slot.id)),
    });
    if(path==='/schedule/bookings'){
      if(req.method()==='GET')return route.fulfill({json:bookings});
      const payload=req.postDataJSON();
      writes.push({payload,key:req.headers()['idempotency-key'],session:req.headers()['x-winterfell-session']});
      const booking={id:'booking-'+writes.length,token_number:writes.length,source:'self',status:'confirmed',
        version:1,risk:'none',deadline:null,slot:slots.find(slot=>slot.id===payload.slot_id),
        ...(payload.dependent_id===dependent.id?{dependent}:{})};
      bookings.push(booking);
      return route.fulfill({status:201,json:booking});
    }
    if(path==='/schedule/reschedule-proposals')return route.fulfill({json:[]});
    if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
    return route.fulfill({status:404,json:{}});
  });

  await page.goto('/book');
  await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  const attendee=dialog.getByRole('combobox',{name:'Who is this appointment for?'});
  const openTime=async()=>{
    await page.getByRole('button',{name:'Explore availability'}).click();
    await dialog.getByRole('button',{name:/Test stylist.*Haircut/}).first().click();
    await expect(attendee.getByRole('option',{name:dependent.name})).toHaveCount(1);
    await expect(attendee.locator('option:checked')).toHaveText('Myself');
  };
  await openTime();
  expect(writes).toHaveLength(0);
  await attendee.selectOption(dependent.id);
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button',{name:'Confirm appointment',exact:true}).click();
  await expect(page.locator('#my-bookings').getByText('Booked for '+dependent.name,{exact:true})).toBeVisible();
  expect(writes[0]).toEqual({payload:expect.objectContaining({slot_id:'morning',dependent_id:dependent.id}),
    key:expect.any(String),session:session.session_id});
  expect(writes[0].key).not.toBe('');

  await openTime();
  await dialog.getByRole('button',{name:'Confirm appointment',exact:true}).click();
  await expect(page.locator('#my-bookings').getByText('WF-0002',{exact:true})).toBeVisible();
  expect(writes[1].payload).toMatchObject({slot_id:'later'});
  expect(writes[1].payload).not.toHaveProperty('dependent_id');
  expect(writes[1].key).not.toBe(writes[0].key);
  await expect(page.locator('#my-bookings').getByText('Booked for '+dependent.name,{exact:true})).toHaveCount(1);
});
