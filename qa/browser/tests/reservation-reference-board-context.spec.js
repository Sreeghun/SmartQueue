import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`exact reference explains why service actions are paused at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'lookup-board-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'lookup-board-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const number=9001234567890123;
    const latest={id:'sample-lookup-booking',token_number:number,status:'checked_in',source:'reception',
      version:5,deadline:null,risk:'none',slot:{tenant_id:tenant.id,timezone:tenant.timezone,
        professional:'ExtendedSyntheticProfessionalName'.repeat(3),service:'ExtendedSyntheticServiceName'.repeat(4),
        starts_at:'2030-01-07T13:00:00Z',estimated_finish:'2030-01-07T13:30:00Z'}};
    const stale={...latest,version:4,status:'confirmed'};
    const exactReads=[],writes=[];
    let boardReads=0;
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/reception-bookings'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const reference=url.searchParams.get('token_number');
        if(reference){
          exactReads.push(reference);
          return route.fulfill({json:[latest]});
        }
        boardReads++;
        if(boardReads===1)return route.fulfill({status:503,json:{message:'Temporary fixture outage'}});
        return route.fulfill({json:[boardReads===2?stale:latest]});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#ops-bookings');
    await expect(panel.getByText(/Reservations are unavailable/)).toBeVisible();
    const input=panel.getByRole('searchbox',{name:'Booking reference'});
    const reference='WF-'+number;
    await input.fill(reference);
    await input.press('Enter');
    const result=panel.getByRole('heading',{name:'Booking result'});
    await expect(result).toBeFocused();
    await expect(result).toHaveAccessibleDescription(/board isn’t ready.*actions stay paused/);
    await expect(panel.getByText(reference,{exact:false})).toBeVisible();
    await expect(panel.getByRole('button',{name:'start',exact:true})).toHaveCount(0);
    await expect(panel.getByRole('button',{name:'check in',exact:true})).toHaveCount(0);
    expect(await panel.evaluate(node=>{
      const article=node.querySelector('article[id^="reservation-"]');
      const label=article.querySelector('strong');
      const text=document.createRange();
      text.selectNodeContents(label);
      const box=article.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth&&Array.from(text.getClientRects())
        .every(rect=>rect.left>=box.left&&rect.right<=box.right);
    })).toBe(true);

    const refresh=page.getByRole('button',{name:'Refresh',exact:true});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(result).toHaveAccessibleDescription(/newer than the reservations board.*Select Refresh/);
    await expect(refresh).toBeFocused();
    await expect(panel.getByRole('button',{name:'start',exact:true})).toHaveCount(0);
    await expect(panel.getByRole('button',{name:'check in',exact:true})).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('button',{name:'start',exact:true})).toBeEnabled();
    await expect(result).not.toHaveAttribute('aria-describedby');
    await expect(refresh).toBeFocused();
    await expect(input).toHaveValue(reference);
    expect(boardReads).toBe(3);
    expect(exactReads).toEqual([String(number)]);
    expect(writes).toEqual([]);
  });
}
