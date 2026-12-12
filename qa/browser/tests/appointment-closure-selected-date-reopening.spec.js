import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`an already closed date can be reviewed from the date field at ${width}px`,async ({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const closed='2030-01-21',other='2030-01-08',available='2030-01-22';
    const tenant={id:'closure-selected-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'closure-selected-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const writes=[];
    let closureReads=0;
    await page.route('**/api/v1/**', async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services'||p==='/branches'||p==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
      if(p==='/schedule/appointment-closures'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
        ++closureReads;
        return route.fulfill({json:{days:[other,closed],timezone:tenant.timezone}});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=configuration');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const summary=page.getByText('Appointment closures',{exact:true});
    await summary.click();
    const panel=page.locator('details').filter({has:summary});
    const input=panel.getByLabel(/Close appointment date/);
    const closeReview=panel.getByRole('button',{name:'Review date closure'});
    const reopeningTrigger=panel.getByRole('button',{name:'Review reopening for this date'});
    await input.fill(closed);
    await expect(input).toHaveAccessibleDescription('This date is already closed for new appointments.');
    await expect(closeReview).toBeDisabled();
    await expect(reopeningTrigger).toBeEnabled();
    const box=await reopeningTrigger.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await reopeningTrigger.focus();
    await page.keyboard.press('Enter');
    const reopening=panel.getByRole('region',{name:'Review reopening'});
    await expect(reopening.getByRole('heading')).toBeFocused();
    await expect(reopening).toContainText(closed);
    await expect(reopening).not.toContainText(other);
    await expect(reopening).toContainText(tenant.timezone);
    await expect(reopening).toContainText('Booked visits stay in place. Walk-ins are not affected.');
    await expect(reopeningTrigger).toHaveAttribute('aria-expanded','true');
    expect(writes).toEqual([]);
    await reopening.getByRole('button',{name:'Cancel review'}).click();
    await expect(reopeningTrigger).toBeFocused();
    await expect(reopening).toHaveCount(0);
    await expect(input).toHaveValue(closed);

    await input.fill(available);
    await expect(reopeningTrigger).toHaveCount(0);
    await expect(closeReview).toBeEnabled();
    await closeReview.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('region',{name:'Review closure'})).toContainText(available);
    expect(closureReads).toBe(1);
    expect(writes).toEqual([]);
  });
}
