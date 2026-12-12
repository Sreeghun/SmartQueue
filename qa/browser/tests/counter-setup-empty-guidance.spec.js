import {expect,test} from '@playwright/test';

for(const [width,text,role] of [[320,200,'manager'],[390,175,'owner'],[1280,125,'manager']]) {
  test(`counter setup distinguishes unavailable services and loaded staff at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'counter-setup-studio',name:'Sample Studio',role,status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'counter-setup-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const person={user_id:'aea220b0-6645-4b6c-81aa-19601327fd2a',role:'counter_staff'};
    const counter={id:'sample-counter',name:'Sample service desk',service_id:'service-a',assigned_user_ids:[person.user_id]};
    const service={id:'service-a',name:'Sample consultation',duration_min:30,active:false};
    const writes=[];
    let staff=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[service]}});
      if(path==='/queue/counters')return route.fulfill({json:[counter]});
      if(path==='/queue/counter-staff')return route.fulfill({json:staff});
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=service-counters');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#service-counters');
    const create=panel.getByRole('button',{name:'Create counter'});
    const assign=panel.getByRole('button',{name:'Assign staff'});
    await expect(create).toBeDisabled();
    await expect(create).toHaveAccessibleDescription(/No active services are listed.*Configuration/);
    await expect(panel.getByLabel('Counter service')).toBeDisabled();
    await expect(panel.getByText('Sample consultation · Inactive service')).toBeVisible();
    await expect(assign).toBeDisabled();
    await expect(assign).toHaveAccessibleDescription(role==='owner'?/Check Staff access, then refresh counters/
      :/Ask a business owner to check Staff access, then refresh counters/);

    const refresh=panel.getByRole('button',{name:'Refresh counters'});
    staff=[person];
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(assign).toHaveAccessibleDescription('Everyone in the loaded staff list is already assigned to this counter.');
    await expect(assign).toBeDisabled();
    staff=[...staff,{user_id:'bfa220b0-6645-4b6c-81aa-19601327fd2a',role:'counter_staff'}];
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(assign).toBeEnabled();
    await expect(assign).not.toHaveAttribute('aria-describedby',/.+/);
    await expect(create).toBeDisabled();
    expect(writes).toEqual([]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
