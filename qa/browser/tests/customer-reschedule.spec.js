import { expect, test } from '@playwright/test';

test('customer can review a new time, retry a conflict, and confirm the change', async ({ page }) => {
  const demo=process.env.SMARTQUEUE_SHIFT_VISIBLE==="1";
  const pause=ms=>demo?new Promise(resolve=>setTimeout(resolve,ms)):Promise.resolve();
  await page.emulateMedia({reducedMotion:'reduce'});
  const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const session={session_id:'move-session',user_id:'move-user',expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:false,can_use_queue:false};
  const base={tenant_id:'move-tenant',service_id:'move-service',business:'Move fixture',category:'salon',timezone:'UTC',professional:'Test stylist',specialty:'Hair',service:'Test service',duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true};
  const previous={...base,id:'old-slot',starts_at:day+'T10:00:00Z',estimated_start:day+'T10:00:00Z',ends_at:day+'T10:30:00Z',estimated_finish:day+'T10:30:00Z',upper_finish:day+'T10:30:00Z'};
  const next={...previous,id:'new-slot',starts_at:day+'T11:00:00Z',estimated_start:day+'T11:00:00Z',ends_at:day+'T11:30:00Z',estimated_finish:day+'T11:30:00Z',upper_finish:day+'T11:30:00Z'};
  const old={id:'existing-booking',token_number:1,slot:previous,source:'self',status:'confirmed',deadline:day+'T12:30:49.123Z',risk:'on_track',version:1};
  const moved={...old,id:'replacement',token_number:2,slot:next};
  const requests=[];
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(), path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/schedule/catalog')return route.fulfill({json:[next]});
    if(path==='/schedule/bookings')return route.fulfill({json:requests.length<2?[old]:[moved]});
    if(path==='/appointment-waitlist'||path==='/appointment-waitlist/options')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/bookings/existing-booking/reschedule'){
      requests.push({data:req.postDataJSON(),idempotency:req.headers()['idempotency-key']});
      return requests.length===1
        ?route.fulfill({status:409,json:{code:'SLOT_UNAVAILABLE',message:'This slot is no longer available.'}})
        :route.fulfill({status:201,json:moved});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/book');
  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Move fixture',exact:true})});
  await expect(card).toBeVisible();
  expect((await card.boundingBox()).width).toBeLessThanOrEqual(545);
  await page.getByRole('button',{name:'Change appointment time'}).click();
  const dialog=page.getByRole('dialog',{name:'Change appointment time'});
  await expect(dialog.getByText(/stays booked unless/)).toBeVisible();
  await dialog.getByRole('combobox',{name:'New appointment time'}).selectOption('new-slot');
  await expect(dialog.getByLabel('Finish-by date',{exact:true})).toHaveValue(day);
  await expect(dialog.getByLabel('Finish-by time',{exact:true})).toHaveValue('12:30');
  expect(requests).toHaveLength(0);
  await pause(5500);
  await dialog.getByRole('button',{name:'Confirm new time'}).click();
  await expect(dialog.getByRole('alert')).toHaveText('This slot is no longer available.');
  await pause(5500);
  await expect(dialog.getByRole('button',{name:'Confirm new time'})).toBeEnabled();
  await dialog.getByRole('button',{name:'Confirm new time'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Appointment changed. Your new reference is WF-0002.')).toBeVisible();
  await pause(Math.min(180_000, Math.max(12_000, Number(process.env.SMARTQUEUE_PREVIEW_HOLD_MS) || 12_000)));
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0].idempotency).toBeTruthy();
  expect(requests[0].data).toMatchObject({slot_id:'new-slot',expected_version:1,deadline:old.deadline,accept_risk:false});
});
