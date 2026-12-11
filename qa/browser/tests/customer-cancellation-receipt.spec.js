import {expect,test} from '@playwright/test';

const day='2026-12-14T12:00:00Z';
const booking={id:'sample-booking',status:'confirmed',source:'self',token_number:7,version:1,
  deadline:null,risk:'none',ahead:null,dependent:{id:'sample-attendee',name:'Sample Guest'},
  slot:{id:'sample-slot',tenant_id:'sample-tenant',service_id:'sample-service',business:'Sample Studio',
    service:'Consultation',professional:'Sample Staff',timezone:'Asia/Kolkata',allocation:'appointment',
    starts_at:day,estimated_finish:'2026-12-14T12:30:00Z',upper_finish:'2026-12-14T12:35:00Z'}};

for(const [width,zoom,mismatch] of [[320,175,'tenant'],[390,175,'attendee'],[1280,150,'version']])
  test(`only an exact appointment cancellation moves history at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install({time:new Date('2026-12-11T10:00:00Z')});
    let current=booking;
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:{session_id:'cancel-session',user_id:'sample-user',
        expires_at:'2030-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false}});
      if(path==='/schedule/bookings')return route.fulfill({json:[current]});
      if(path==='/schedule/bookings/sample-booking'){
        expect(req.method()).toBe('PATCH');
        expect(req.headers()['x-winterfell-session']).toBe('cancel-session');
        writes.push(req.postDataJSON());
        const cancelled={...booking,status:'cancelled',version:2};
        if(writes.length===1)return route.fulfill({json:{...cancelled,...(mismatch==='tenant'
          ?{slot:{...booking.slot,tenant_id:'wrong-tenant',business:'Wrong clinic'}}
          :mismatch==='attendee'?{dependent:{id:'wrong-attendee',name:'Wrong attendee'}}:{version:1})}});
        current=cancelled;
        return route.fulfill({json:current});
      }
      if(path.includes('/waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book#my-bookings');
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    const history=page.locator('#my-bookings');
    const card=history.getByRole('article').filter({hasText:'Consultation'});
    const review=card.getByRole('region',{name:'Review cancellation'});
    const confirm=review.getByRole('button',{name:'Confirm cancellation'});
    await card.getByRole('button',{name:'Cancel booking',exact:true}).press('Enter');
    await expect(review.getByRole('button',{name:'Keep appointment'})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(review.getByRole('alert')).toContainText('Refresh the appointment');
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeFocused();
    await expect(history.getByText('Wrong attendee')).toBeHidden();
    await expect(history.getByText('Wrong clinic')).toBeHidden();
    await expect(history.getByText('Cancelled',{exact:true})).toBeHidden();
    await page.keyboard.press('Enter');
    expect(writes).toHaveLength(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await confirm.scrollIntoViewIfNeeded();
    expect(await confirm.evaluate(el=>{
      const r=el.getBoundingClientRect(),panel=el.closest('section').getBoundingClientRect();
      return r.height>=44&&r.left>=panel.left+4&&r.right<=panel.right-4;
    })).toBe(true);
    if(width===390)await review.screenshot({path:info.outputPath('cancellation-receipt-recovery.png'),animations:'disabled'});
    await page.clock.fastForward(500);
    await history.getByRole('button',{name:'Refresh',exact:true}).press('Enter');
    await expect(confirm).toBeEnabled();
    await confirm.press('Enter');
    await expect(history.getByRole('heading',{name:'My bookings',exact:true})).toBeFocused();
    await expect(page.getByRole('status').filter({hasText:'Appointment WF-0007 cancelled.'})).toBeVisible();
    await history.getByText('Past appointments (1)',{exact:true}).press('Enter');
    await expect(card.getByText('Cancelled',{exact:true})).toBeVisible();
    expect(writes).toEqual([{action:'cancel',expected_version:1},{action:'cancel',expected_version:1}]);
  });
