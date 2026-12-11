import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,150],[1280,100]]){
  test('manager explicitly reviews the exact business date before changing closure at '+width,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    const first='2099-06-15',existing='2099-06-16',timezone='Asia/Kolkata';
    const tenant={id:'closure-review-business',name:'Sample Studio',status:'active',role:'manager',timezone};
    const session={session_id:'closure-review-session',user_id:'closure-manager',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const writes=[];
    let dates=[existing];
    let uncertain=false;
    let failedRecheck=false;
    await page.route('**/api/v1/**',route=>{
      const request=route.request(),path=new URL(request.url()).pathname.replace('/api/v1','');
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path.startsWith('/schedule/appointment-closures')){
        expect(request.headers()['x-tenant-id']).toBe(tenant.id);
        expect(request.headers()['x-winterfell-session']).toBe(session.session_id);
        if(request.method()==='GET'){
          if(uncertain&&!failedRecheck){
            failedRecheck=true;
            return route.fulfill({status:503,json:{message:'Closure list unavailable.'}});
          }
          return route.fulfill({json:{days:dates,timezone}});
        }
        const closed=request.method()==='PUT';
        const day=closed?request.postDataJSON().day:path.split('/').at(-1);
        writes.push({closed,day});
        dates=closed?[...dates,day].sort():dates.filter(d=>d!==day);
        return route.fulfill({json:{day:uncertain?first:day,closed}});
      }
      if(['/services','/branches','/resources'].includes(path))return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });
    await page.goto('/operations?tab=configuration');
    await page.addStyleTag({content:'html{font-size:'+text+'%!important}'});
    const summary=page.getByText('Appointment closures',{exact:true});
    await summary.click();
    const card=page.locator('details').filter({has:summary});
    const dayInput=card.getByLabel(/Close appointment date/);
    const review=card.getByRole('button',{name:'Review date closure'});
    await dayInput.fill(first);
    await review.focus();
    await page.keyboard.press('Enter');
    const closure=card.getByRole('region',{name:'Review closure'});
    await expect(closure.getByRole('heading')).toBeFocused();
    await expect(closure).toContainText(first);
    await expect(closure).toContainText(timezone);
    await expect(closure).toContainText('Booked visits stay in place. Walk-ins are not affected.');
    await closure.screenshot({path:info.outputPath('closure-review.png'),animations:'disabled'});
    expect(await closure.evaluate(region=>{
      const bounds=region.getBoundingClientRect();
      const controls=[...region.querySelectorAll('button')].map(el=>el.getBoundingClientRect());
      const overflow=document.documentElement.scrollWidth<=innerWidth?[]:[...document.querySelectorAll('body *')].flatMap(el=>{
        const r=el.getBoundingClientRect();
        return el.checkVisibility()&&r.width>0&&r.right>innerWidth+1?
          [{control:el.getAttribute('class')??el.tagName,text:(el.textContent??'').slice(0,55),right:r.right}]:[];
      }).slice(-12);
      return {page:document.documentElement.scrollWidth<=innerWidth,overflow,
        review:region.scrollWidth<=region.clientWidth,
        controls:controls.every(r=>r.height>=44&&r.left>=bounds.left&&r.right<=bounds.right),
        stacked:controls[0].right<=controls[1].left||controls[0].bottom<=controls[1].top};
    })).toEqual({page:true,overflow:[],review:true,controls:true,stacked:true});
    expect(writes).toEqual([]);
    await closure.getByRole('button',{name:'Cancel review'}).click();
    await expect(review).toBeFocused();
    await expect(dayInput).toHaveValue(first);
    expect(writes).toEqual([]);
    await review.click();
    await dayInput.fill(existing);
    await expect(closure).toHaveCount(0);
    await expect(review).toBeDisabled();
    await dayInput.fill(first);
    await review.click();
    await closure.getByRole('button',{name:'Confirm closure'}).click();
    await expect(card.getByRole('status').filter({hasText:'Date closed for new appointments.'})).toBeVisible();
    expect(writes).toEqual([{closed:true,day:first}]);
    const reopen=card.getByRole('button',{name:'Reopen '+existing});
    await reopen.click();
    const reopening=card.getByRole('region',{name:'Review reopening'});
    await expect(reopening).toContainText(existing);
    await expect(reopening).toContainText('Eligible times can be booked again.');
    expect(writes).toHaveLength(1);
    await reopening.getByRole('button',{name:'Confirm reopening'}).click();
    await expect(card.getByRole('status').filter({hasText:'Date reopened for new appointments.'})).toBeVisible();
    await expect(reopen).toHaveCount(0);
    await expect(card.getByRole('button',{name:'Reopen '+first})).toBeVisible();
    expect(writes).toEqual([{closed:true,day:first},{closed:false,day:existing}]);
    if(width===390){
      uncertain=true;
      await dayInput.fill(existing);
      await review.click();
      await closure.getByRole('button',{name:'Confirm closure'}).click();
      await expect(card.getByRole('alert')).toHaveText('Closure list unavailable.');
      await expect(card.getByRole('status').filter({hasText:'The change was not confirmed.'})).toBeVisible();
      await expect(card.getByRole('status').filter({hasText:'Date closed for new appointments.'})).toHaveCount(0);
      await expect(card.getByRole('button',{name:/^Reopen /})).toHaveCount(0);
      await expect(review).toHaveCount(0);
      expect(writes).toHaveLength(3);
      await card.getByRole('button',{name:'Refresh appointment closures'}).click();
      await expect(reopen).toBeVisible();
      expect(writes).toHaveLength(3);
    }
  });
}
