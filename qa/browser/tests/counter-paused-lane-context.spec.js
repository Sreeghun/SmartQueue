import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`paused lane separates an existing service from the next call at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'paused-assignment-studio',name:'Sample Studio',timezone:'Asia/Kolkata',status:'active',role:'counter_staff'};
    const session={session_id:'paused-assignment-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:false,can_use_queue:true};
    const east={
      id:'east-assigned',name:'East Extended Consultation Counter',service:'ExtendedSyntheticConsultationService'.repeat(3),
      session_id:'east-lane',session_status:'paused',waiting:1,next_token:{id:'waiting-east',number:33,version:1},
      active:{id:'active-east',number:32,version:4,status:'serving',starts_at:'2030-01-07T11:30:00Z',
        expected_end:'2030-01-07T12:15:00Z'},
    };
    const west={
      id:'west-assigned',name:'West Counter',service:'Sample Therapy',
      session_id:'west-lane',session_status:'open',waiting:1,next_token:{id:'waiting-west',number:34,version:2},active:null,
    };
    const writes=[],reserveReads=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){
        writes.push({path:p,method:req.method(),body:req.postDataJSON()});
        if(p==='/schedule/reception-bookings/active-east'&&req.postDataJSON().action==='extend'){
          east.active={...east.active,version:5,expected_end:'2030-01-07T12:20:00Z'};
          return route.fulfill({json:{status:'serving',version:5}});
        }
        if(p==='/schedule/reception-bookings/active-east'&&req.postDataJSON().action==='complete'){
          east.active=null;
          return route.fulfill({json:{status:'completed',version:6}});
        }
        return route.fulfill({status:409,json:{code:'UNEXPECTED_WRITE'}});
      }
      if(p==='/queue/my-counters'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        return route.fulfill({json:[east,west]});
      }
      if(p.endsWith('/dispatch-options')){
        reserveReads.push(p);
        return route.fulfill({json:{counters:[],slots:[],timezone:tenant.timezone}});
      }
      const response={'/auth/web/session':session,'/tenants':{items:[tenant]}}[p];
      return route.fulfill(response?{json:response}:{status:404});
    });

    await page.goto('/queue');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const eastPanel=page.getByRole('region',{name:east.name});
    const westPanel=page.getByRole('region',{name:west.name});
    const note=eastPanel.locator('p').filter({hasText:'New calls are paused.'});
    const complete=eastPanel.getByRole('button',{name:'Complete service'});
    const eastFind=eastPanel.getByRole('button',{name:'Find walk-in reserves'});
    const westFind=westPanel.getByRole('button',{name:'Find walk-in reserves'});
    await expect(note).toContainText('Keep managing the visit already at this counter.');
    await expect(note).toContainText('Waiting tickets keep their place.');
    await expect(complete).toBeEnabled();
    await expect(eastFind).toHaveCount(0);
    await expect(westFind).toBeEnabled();
    await expect(westPanel.getByText(/New calls are paused/)).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(reserveReads).toEqual([]);
    const checkFit=async()=>{
      expect(await eastPanel.evaluate(node=>{
        const card=node.getBoundingClientRect();
        const buttons=[...node.querySelectorAll('button')].map(button=>button.getBoundingClientRect());
        return document.documentElement.scrollWidth<=innerWidth&&node.scrollWidth<=node.clientWidth+1&&
          buttons.every((box,i)=>box.width>=44&&box.height>=44&&box.left>=card.left&&box.right<=card.right&&
            buttons.slice(i+1).every(other=>box.right<=other.left||other.right<=box.left||box.bottom<=other.top||other.bottom<=box.top));
      })).toBe(true);
    };
    await checkFit();

    await eastPanel.getByLabel('Minutes still needed').fill('20');
    const update=eastPanel.getByRole('button',{name:'Update finish estimate'});
    await update.focus();
    await page.keyboard.press('Enter');
    await expect(eastPanel.getByText(/Current estimated finish.*5:50 pm/)).toBeVisible();
    await expect(eastPanel.getByText('1 waiting · Queue paused')).toBeVisible();
    await expect(eastFind).toHaveCount(0);
    await expect(westFind).toBeEnabled();
    await expect(complete).toBeEnabled();
    expect(reserveReads).toEqual([]);
    expect(writes).toEqual([{path:'/schedule/reception-bookings/active-east',method:'PATCH',
      body:{action:'extend',expected_version:4,remaining_min:20}}]);

    await complete.focus();
    await page.keyboard.press('Enter');
    await expect(complete).toHaveCount(0);
    await expect(note).not.toContainText('Keep managing');
    await expect(note).toContainText('Waiting tickets keep their place.');
    await expect(eastPanel.getByText('1 waiting · Queue paused')).toBeVisible();
    await expect(eastFind).toHaveCount(0);
    await expect(westFind).toBeEnabled();
    expect(writes).toEqual([
      {path:'/schedule/reception-bookings/active-east',method:'PATCH',body:{action:'extend',expected_version:4,remaining_min:20}},
      {path:'/schedule/reception-bookings/active-east',method:'PATCH',body:{action:'complete',expected_version:5}},
    ]);
    expect(reserveReads).toEqual([]);

    east.session_status='open';
    const refresh=page.getByRole('button',{name:'Refresh counters'});
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(eastFind).toBeEnabled();
    await expect(note).toHaveCount(0);
    await expect(eastPanel.getByText('WF-0033',{exact:true})).toBeVisible();
    await expect(refresh).toBeFocused();
    expect(writes).toHaveLength(2);
    expect(reserveReads).toEqual([]);
    await checkFit();
  });
}
