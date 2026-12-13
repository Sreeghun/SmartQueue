import {expect,test} from '@playwright/test';

for(const [width,text,uncertain] of [[320,200,true],[390,175,false],[1280,125,true]]) {
  test(`reception carries only the reviewed visit reference to Reservations at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'reception-handoff-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'reception-handoff-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const code='Appointment '+'e'.repeat(43),nextCode='Appointment '+'f'.repeat(43),writes=[],lookups=[];
    let nextVisit=false;
    const visit={id:'test-visit',token_number:12,source:'reception',status:'checked_in',version:1,deadline:null,risk:'none',
      slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',service:'Sample consultation',
        starts_at:'2030-01-07T08:00:00Z',estimated_finish:'2030-01-07T08:30:00Z'}};
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path.startsWith('/schedule/appointment-check-in')){
        expect(req.method()).toBe('POST');
        expect(req.postDataJSON()).toEqual({code:nextVisit?nextCode:code});
      }
      if(path==='/schedule/appointment-check-in/preview')return route.fulfill({json:{
        token_number:nextVisit?34:12,service:visit.slot.service,starts_at:visit.slot.starts_at,timezone:tenant.timezone}});
      if(req.method()!=='GET')writes.push(path);
      if(path==='/schedule/appointment-check-in')return route.fulfill(uncertain&&!nextVisit?{status:503,json:{message:'No receipt'}}:
        {json:{token_number:nextVisit?34:12,status:'checked_in'}});
      if(path==='/schedule/reception-bookings'&&url.searchParams.has('token_number')){
        lookups.push(url.searchParams.get('token_number'));
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        const target=url.searchParams.get('token_number')==='34'
          ?{...visit,id:'second-test-visit',token_number:34}:visit;
        return route.fulfill({json:[target]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reception');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.getByRole('region',{name:'Appointment QR at reception'});
    const field=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
    await field.fill(code);
    await field.press('Enter');
    await panel.getByRole('button',{name:'Check in only'}).click();
    const handoff=panel.getByRole('button',{name:uncertain?'Check Reservations':'Open Reservations'});
    await handoff.focus();
    await page.keyboard.press('Enter');
    const board=page.locator('#ops-bookings');
    const reference=board.getByRole('searchbox',{name:'Booking reference'});
    await expect(reference).toBeFocused();
    await expect(reference).toHaveValue('WF-0012');
    await expect(board.getByText('Select Find booking to check the new reference.')).toBeVisible();
    expect(new URL(page.url()).search).toBe('?tab=reservations');
    expect(lookups).toEqual([]);
    expect(await board.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await reference.press('Enter');
    await expect(board.getByRole('heading',{name:'Booking result'})).toBeFocused();
    await expect(board.getByText(/WF-0012 · Sample professional/)).toBeVisible();
    expect(lookups).toEqual(['12']);
    expect(writes).toEqual(['/schedule/appointment-check-in']);
    await page.goBack();
    await expect(panel).toBeVisible();
    await panel.getByRole('button',{name:'Open Reservations'}).click();
    await expect(reference).toHaveValue('');
    expect(lookups).toEqual(['12']);

    await page.goBack();
    await expect(panel).toBeVisible();
    nextVisit=true;
    await field.fill(nextCode);
    await field.press('Enter');
    await panel.getByRole('button',{name:'Check in only'}).press('Enter');
    await panel.getByRole('button',{name:'Open Reservations'}).press('Enter');
    await expect(reference).toBeFocused();
    await expect(reference).toHaveValue('WF-0034');
    expect(lookups).toEqual(['12']);
    expect(new URL(page.url()).search).toBe('?tab=reservations');
    await reference.press('Enter');
    await expect(board.getByRole('heading',{name:'Booking result'})).toBeFocused();
    await expect(board.getByText(/WF-0034 · Sample professional/)).toBeVisible();
    await expect(board.getByText(/WF-0012 · Sample professional/)).toHaveCount(0);
    expect(lookups).toEqual(['12','34']);
    expect(writes).toEqual(Array(2).fill('/schedule/appointment-check-in'));
  });
}
