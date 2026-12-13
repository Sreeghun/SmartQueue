import {expect,test} from '@playwright/test';

for(const [width,zoom] of [[320,200],[390,175]]){
  test(`confirmed booking survives a separate history outage as read-only at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:"reduce"});
    const day=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const session={session_id:'single-confirm-session',user_id:'customer',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:false,can_use_queue:false};
    const begins=day+'T10:00:00Z',finishes=day+'T10:30:00Z';
    const slot={id:'morning',tenant_id:'sample-studio',service_id:'sample-service',business:'Sample Studio',
      category:'salon',timezone:'UTC',professional:'Sample stylist',specialty:'Hair',service:'Haircut',
      duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,
      starts_at:begins,ends_at:finishes,estimated_start:begins,estimated_finish:finishes,upper_finish:finishes};
    const booking={id:'booking-verified',status:'confirmed',token_number:31,version:1,source:'self',risk:'none',deadline:null,slot};
    const writes=[];
    let saved=false;
    let savedReads=0;
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/account/dependents')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/catalog')return route.fulfill({json:saved?[]:[slot]});
      if(path==='/schedule/bookings'){
        if(req.method()==='GET'){
          if(!saved)return route.fulfill({json:[]});
          expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
          return ++savedReads===1?route.fulfill({status:503,json:{}}):route.fulfill({json:[booking]});
        }
        writes.push({key:req.headers()['idempotency-key'],body:req.postDataJSON()});
        saved=true;
        return route.fulfill({status:201,json:booking});
      }
      if(path.includes('/waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto('/book');
    await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+'px');
    await page.getByRole('button',{name:'Explore availability'}).click();
    const dialog=page.getByRole('dialog',{name:'Book your visit'});
    await dialog.getByRole('button',{name:/Sample stylist.*Haircut/}).click();
    const action=dialog.getByRole('button',{name:'Confirm appointment',exact:true});
    await action.click();
    const message=page.getByRole('status').filter({hasText:'Booking confirmed. Your appointment is now in My bookings.'});
    await expect(dialog).not.toBeVisible();
    await expect(message).toBeVisible();
    const anchor=message.locator('..').getByRole('link',{name:'View My bookings'});
    await expect(anchor).toBeFocused();
    await anchor.press('Enter');
    await expect(page).toHaveURL(/#my-bookings$/);
    const history=page.locator('#my-bookings');
    await expect(history.getByRole('heading',{name:'My bookings',exact:true})).toBeFocused();
    await expect(history.getByRole('alert')).toContainText('Refresh before making changes.');
    const card=history.getByRole('article').filter({has:page.getByText('WF-0031',{exact:true})});
    await expect(card).toBeVisible();
    await expect(card.getByRole('button',{name:'Cancel booking',exact:true})).toHaveCount(0);
    await expect(card.getByRole('button',{name:'Change appointment time',exact:true})).toHaveCount(0);
    await expect(message).toBeVisible();
    const refresh=history.getByRole('button',{name:'Refresh',exact:true});
    await refresh.press('Enter');
    await expect(history.getByRole('alert')).toHaveCount(0);
    await expect(card.getByRole('button',{name:'Cancel booking',exact:true})).toBeVisible();
    await expect(refresh).toBeFocused();
    expect(savedReads).toBe(2);
    expect(writes).toHaveLength(1);
    expect(writes[0].body.slot_id).toBe(slot.id);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
