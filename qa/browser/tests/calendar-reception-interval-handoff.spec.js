import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[768,150],[1280,125]]) {
  test(`calendar hands off an exact reception interval at ${width}px`,async ({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const tenant={id:'calendar-handoff-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'calendar-handoff-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const common={tenant_id:tenant.id,timezone:tenant.timezone,professional:'Same sample professional',
      available:true,allocation:'appointment',published:true,duration_min:30,buffer_min:0};
    const first={...common,id:'time-a',service:'Sample assessment',branch_name:'Sample west branch',starts_at:'2030-01-08T09:00:00Z'};
    const second={...common,id:'time-b',service:'Sample follow-up consultation',branch_name:'Sample east branch',starts_at:'2030-01-08T09:00:00Z'};
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots')return route.fulfill({json:url.searchParams.get('day')==='2030-01-08'?[first,second]:[]});
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    await calendar.getByRole('button',{name:'Check next date'}).click();
    const handoff=calendar.getByRole('listitem').filter({hasText:second.service})
      .getByRole('button',{name:'Reserve at reception'});
    await handoff.focus();
    await page.keyboard.press('Enter');
    const form=page.locator('#reception-form form').filter({has:page.getByLabel('Reserved interval')});
    const picker=form.getByLabel('Reserved interval');
    const summary=form.locator('#reception-selected-interval');
    const destination=page.locator('#operations-active-panel[data-operations-tab="reception"]');
    await expect(destination).toBeFocused();
    await expect(destination.getByRole('heading',{name:'Reception booking'})).toBeVisible();
    for(let n=0;n<12 && !await picker.evaluate(el=>document.activeElement===el);n++){
      await page.keyboard.press('Tab');
      const stayed=await destination.evaluate(el=>el.contains(document.activeElement));
      expect(stayed).toBe(true);
    }
    await expect(picker).toBeFocused();
    await expect(picker).toBeInViewport();
    expect(await picker.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.height>=44 && r.left>=0 && r.right<=innerWidth &&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })).toBe(true);
    await expect(picker).toHaveValue(second.id);
    await expect(picker).toHaveAttribute('aria-describedby','reception-selected-interval');
    await expect(summary).toContainText(second.service);
    await expect(summary).toContainText(second.branch_name);
    await expect(summary).toContainText('8 January 2030 · 14:30 GMT+5:30 · Asia/Kolkata');
    await expect(summary).toContainText('Appointment · Open · Published');
    await expect(summary).not.toContainText(first.service);
    await expect(form.getByRole('button',{name:'Confirm reception reservation'})).toBeEnabled();
    await picker.selectOption(first.id);
    await expect(summary).toContainText(first.service);
    await expect(summary).toContainText(first.branch_name);
    await expect(summary).not.toContainText(second.branch_name);
    await picker.selectOption('');
    await expect(summary).toHaveCount(0);
    await expect(form.getByRole('button',{name:'Confirm reception reservation'})).toBeDisabled();
    expect(writes).toEqual([]);
    expect(await form.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
