import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[1280,125]]) {
  test(`reservations filters only loaded progress and still finds older references at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'reservation-progress-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'progress-filter-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const fixture=(id,token_number,status)=>({id,token_number,status,source:'reception',version:1,deadline:null,risk:'none',
      slot:{tenant_id:tenant.id,timezone:tenant.timezone,professional:'Sample professional',service:'Sample specialist consultation',
        starts_at:'2030-01-07T08:00:00Z',estimated_finish:'2030-01-07T08:30:00Z'}});
    const rows=[fixture('confirmed',21,'confirmed'),fixture('checked-in',22,'checked_in'),fixture('serving',23,'serving')];
    const older=fixture('older',16,'completed');
    const reads=[],writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/reception-bookings'){
        const token=url.searchParams.get('token_number');
        reads.push(token);
        return route.fulfill({json:token==='16'?[older]:token==='21'?[rows[0]]:rows});
      }
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#ops-bookings');
    const filter=panel.getByLabel('Show loaded reservations');
    const item=n=>panel.locator('article[id^="reservation-"]').filter({hasText:`WF-00${n}`});
    await expect(item(23)).toBeVisible();
    await expect(filter).toHaveAccessibleDescription(/up to 100.*exact reference/);
    const box=await filter.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    await filter.selectOption('checked_in');
    await expect(item(22)).toBeVisible();
    await expect(item(21)).toHaveCount(0);
    await expect(item(23)).toHaveCount(0);
    await expect(panel.getByText('1 matching loaded reservation.')).toBeVisible();
    await filter.selectOption('serving');
    await expect(item(23)).toBeVisible();
    await expect(item(22)).toHaveCount(0);
    expect(await item(23).evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await filter.selectOption('completed');
    await expect(panel.getByText('No loaded reservations match this status.')).toBeVisible();
    expect(reads).toEqual([null]);
    const search=panel.getByRole('searchbox',{name:'Booking reference'});
    await search.fill('WF-0016');
    await search.press('Enter');
    await expect(item(16)).toBeVisible();
    await expect(filter).toHaveCount(0);
    await expect(item(16).getByRole('button')).toHaveCount(0);
    await panel.getByRole('button',{name:'Clear lookup'}).click();
    await expect(filter).toHaveValue('completed');
    await expect(panel.getByText('No loaded reservations match this status.')).toBeVisible();
    expect(reads).toEqual([null,'16']);
    expect(writes).toEqual([]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);

    await search.fill('WF-0021');
    await search.press('Enter');
    const heading=panel.getByRole('heading',{name:'Booking result'});
    await expect(heading).toBeFocused();
    await expect(item(21)).toContainText('· confirmed');
    await expect(item(16)).toHaveCount(0);
    await page.setViewportSize({width:width===320?1280:320,height:850});
    await expect(heading).toBeFocused();
    await expect(search).toHaveValue('WF-0021');
    await expect(item(21)).toContainText('· confirmed');
    await expect(filter).toHaveCount(0);
    expect(reads).toEqual([null,'16','21']);
    expect(writes).toEqual([]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await panel.getByRole('button',{name:'Clear lookup'}).press('Enter');
    await expect(filter).toHaveValue('completed');
    await expect(panel.getByText('No loaded reservations match this status.')).toBeVisible();
    expect(reads).toEqual([null,'16','21']);
    expect(writes).toEqual([]);
  });
}
