import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`Disruption Tracker wraps long equipment names and keeps keyboard review in place at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'disruption-long-equipment',name:'Sample studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'fixture-disruption-reflow',user_id:'fixture-user',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const incident={id:'fixture-equipment-incident',cause:'equipment_failure',subject_label:'SyntheticDiagnosticEquipment'.repeat(4),
      blocks_appointments:false,start_at:'2030-01-07T12:00:00Z',end_at:'2030-01-07T13:00:00Z',resolved_at:null};
    let releaseOld,markOldDone;
    const held=new Promise(resolve=>{releaseOld=resolve;});
    const oldDone=new Promise(resolve=>{markOldDone=resolve;});
    const proposalReads=[],writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET'){writes.push([path,req.method()]);return route.fulfill({status:409,json:{}});}
      if(path===`/schedule/disruptions/${incident.id}/proposals`){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        proposalReads.push(path);
        if(proposalReads.length===1){
          await held;
          try{
            return await route.fulfill({json:{items:[{proposal_id:'stale',token_number:9999,status:'pending',
              original_starts_at:incident.start_at,proposed_starts_at:incident.end_at,
              expires_at:'2030-01-07T12:30:00Z'}],has_more:false}});
          }catch{/* The superseded request can already be closed. */}
          finally{markOldDone();}
          return;
        }
        return route.fulfill({json:{items:[],has_more:false}});
      }
      const fixtures={
        '/auth/web/session':session,'/tenants':{items:[tenant]},
        '/services':{items:[]},'/branches':{items:[],next_cursor:null},
        '/schedule/disruptions':{items:[incident],has_more:false},
      };
      return route.fulfill({json:fixtures[path]??[]});
    });
    try{
      await page.goto('/operations?tab=reservations');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const summary=page.getByText('Disruption tracker',{exact:true});
      const tracker=summary.locator('xpath=..');
      await summary.press('Enter');
      const resolve=tracker.getByRole('button',{name:'Mark resolved',exact:true});
      await resolve.press('Enter');
      const review=tracker.getByRole('group',{name:'Review disruption resolution'});
      const keep=review.getByRole('button',{name:'Keep open'});
      const confirm=review.getByRole('button',{name:'Confirm resolution'});
      await expect(keep).toBeFocused();
      await expect(review).toContainText(incident.subject_label);
      const [keepBox,confirmBox]=await Promise.all([keep.boundingBox(),confirm.boundingBox()]);
      for(const box of [keepBox,confirmBox]){
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x+box.width).toBeLessThanOrEqual(width);
      }
      expect(keepBox.x+keepBox.width<=confirmBox.x || keepBox.y+keepBox.height<=confirmBox.y).toBe(true);
      const fit=()=>tracker.evaluate(node=>node.scrollWidth<=node.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth);
      expect(await fit()).toBe(true);
      await page.keyboard.press('Escape');
      await expect(review).toHaveCount(0);
      await expect(resolve).toBeFocused();

      await tracker.getByRole('button',{name:'View proposal status'}).press('Enter');
      await expect.poll(()=>proposalReads.length).toBe(1);
      const refresh=tracker.getByRole('button',{name:'Refresh proposal status'});
      await refresh.press('Enter');
      await expect.poll(()=>proposalReads.length).toBe(2);
      await expect(tracker.getByText('No proposals were issued from this disruption on this page.')).toBeVisible();
      releaseOld();
      await oldDone;
      await expect(tracker.getByText(/WF-9999/)).toHaveCount(0);
      await expect(refresh).toBeFocused();
      expect(await fit()).toBe(true);
      expect(writes).toEqual([]);
    }finally{releaseOld();await page.unrouteAll({behavior:'wait'});}
  });
}
