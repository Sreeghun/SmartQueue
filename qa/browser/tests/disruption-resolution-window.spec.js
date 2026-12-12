import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[1280,125]]) {
  test(`resolution distinguishes disruption dates and availability consequences at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'incident-resolution-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'incident-resolution-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const first={id:'report-a',cause:'branch_closure',subject_label:'Sample branch',blocks_appointments:true,
      start_at:'2030-01-07T18:00:00Z',end_at:'2030-01-07T19:00:00Z',resolved_at:null};
    const second={...first,id:'report-b',blocks_appointments:false,start_at:'2030-01-08T18:00:00Z',end_at:'2030-01-08T19:00:00Z'};
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services'||path==='/branches')return route.fulfill({json:{items:[],next_cursor:null}});
      if(path==='/schedule/disruptions')return route.fulfill({json:{items:[first,second],has_more:false}});
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=reservations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    await page.getByText('Disruption tracker',{exact:true}).click();
    const review=page.getByRole('group',{name:'Review disruption resolution'});
    const buttons=page.getByRole('button',{name:'Mark resolved',exact:true});
    await expect(buttons).toHaveCount(2);
    const blocked=buttons.first();
    await blocked.focus();
    await page.keyboard.press('Enter');
    await expect(review.getByRole('button',{name:'Keep open'})).toBeFocused();
    await expect(review).toContainText('Start: 7 January 2030 · 23:30 GMT+5:30');
    await expect(review).toContainText('End: 8 January 2030 · 00:30 GMT+5:30 (Asia/Kolkata)');
    await expect(review).toContainText('Resolving lifts this disruption’s block on new appointments.');
    await expect(review).toContainText('Existing bookings won’t change.');
    const confirm=review.getByRole('button',{name:'Confirm resolution'});
    const box=await confirm.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await review.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    await expect(blocked).toBeFocused();
    await buttons.last().click();
    await expect(review).toContainText('Start: 8 January 2030 · 23:30 GMT+5:30');
    await expect(review).toContainText('End: 9 January 2030 · 00:30 GMT+5:30 (Asia/Kolkata)');
    await expect(review).toContainText('This disruption is not blocking new appointments. Resolving only closes the incident.');
    await review.getByRole('button',{name:'Keep open'}).click();
    await expect(review).toHaveCount(0);
    await expect(buttons.last()).toBeFocused();
    expect(writes).toEqual([]);
  });
}
