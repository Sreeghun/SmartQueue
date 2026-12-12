import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`calendar explains when a capacity filter hides a replacement at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const tenant={id:'filter-move-studio',name:'Sample Studio',role:'receptionist',timezone:'UTC',status:'active'};
    const session={session_id:'filter-move-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const monday='2030-01-07',tuesday='2030-01-08';
    const common={tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample Professional',professional_id:'sample-pro',
      service:'Sample consultation',service_id:'sample-service',branch_name:'Sample branch',
      duration_min:30,buffer_min:0,allocation:'appointment',published:true};
    const original={...common,id:'original-slot',starts_at:monday+'T10:00:00Z',available:false};
    const replacement={...common,id:'compatible-slot',starts_at:monday+'T11:00:00Z',available:true};
    const walkIn={...common,id:'walk-in-slot',starts_at:monday+'T12:00:00Z',
      allocation:'walk_in',published:false,available:true};
    const other={...common,id:'other-slot',service:'Other consultation',service_id:'other-service',
      starts_at:tuesday+'T12:00:00Z',available:true};
    const booking={id:'sample-booking',token_number:94,slot:original,source:'self',status:'confirmed',version:3};
    const reads=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        const date=url.searchParams.get('day');
        reads.push(date);
        return route.fulfill({json:date===monday?[original,replacement,walkIn]:[other]});
      }
      if(p==='/schedule/reception-bookings')return route.fulfill({json:[booking]});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const mode=calendar.getByRole('button',{name:width===320?'Week overview':'Day grid'});
    if(width===390)await mode.click();
    const capacity=calendar.getByLabel('Capacity');
    await capacity.selectOption('walk_in');
    const moves=calendar.getByRole('region',{name:'Calendar moves'});
    const originalButton=moves.getByRole('button',{name:/Select WF-0094/});
    await originalButton.focus();
    await page.keyboard.press('Enter');
    await expect(originalButton).toBeFocused();
    await expect(originalButton).toHaveAttribute('aria-pressed','true');
    await expect(moves.getByRole('status')).toContainText('The capacity filter hides a compatible replacement on this page.');
    const show=moves.getByRole('button',{name:'Show all loaded intervals'});
    const review=calendar.getByRole('button',{name:'Review replacement'});
    await expect(review).toHaveCount(0);
    const box=await show.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await calendar.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    await show.focus();
    await page.keyboard.press('Enter');
    await expect(calendar.getByText(/7 January 2030 · UTC/)).toBeFocused();
    await expect(capacity).toHaveValue('all');
    await expect(originalButton).toHaveAttribute('aria-pressed','true');
    await expect(mode).toHaveAttribute('aria-pressed','true');
    await expect(review).toHaveCount(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(reads).toEqual([monday]);
    expect(writes).toEqual([]);

    const dateAction=width===320
      ?calendar.getByRole('button',{name:/Tuesday.*8 January/})
      :calendar.getByRole('button',{name:'Next day'});
    await dateAction.focus();
    await page.keyboard.press('Enter');
    await expect(moves.getByRole('status')).toContainText('Selected WF-0094. No compatible replacement on this loaded page.');
    await expect(review).toHaveCount(0);
    await expect(show).toHaveCount(0);
    await expect(dateAction).toBeFocused();
    expect(reads).toEqual([monday,tuesday]);
    expect(writes).toEqual([]);
  });
}
