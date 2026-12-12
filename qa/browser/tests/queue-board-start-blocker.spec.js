import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175],[1280,125]]) {
  test(`queue explains why checked-in service cannot start at ${width}px`,async ({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T08:00:00Z'));
    const tenant={id:'queue-guidance-studio',name:'Sample Studio',role:'receptionist',status:'active',timezone:'UTC'};
    const session={session_id:'queue-guidance-session',user_id:'operator',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const past={starts_at:'2030-01-07T07:50:00Z',estimated_finish:'2030-01-07T08:20:00Z',
      timezone:'UTC',service:'Sample consultation',professional:'Sample professional',allocation:'appointment'};
    const rows=[
      {id:'held',token_number:11,counter_id:'assigned',call_held:true,ahead:2,slot:past},
      {id:'ordered',token_number:12,ahead:2,slot:past},
      {id:'future',token_number:13,ahead:0,slot:{...past,starts_at:'2030-01-07T08:15:00Z'}},
      {id:'unknown',token_number:14,ahead:null,slot:past},
      {id:'ready',token_number:15,ahead:0,slot:past},
    ].map(row=>({status:'checked_in',version:1,...row}));
    let current=rows;
    const writes=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(path);
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(path==='/services')return route.fulfill({json:{items:[]}});
      if(path==='/schedule/queue')return route.fulfill({json:current});
      return route.fulfill({json:[]});
    });
    await page.goto('/queue');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const row=n=>page.locator('.wf-queue-row').filter({hasText:`WF-00${n}`});
    const start=n=>row(n).getByRole('button',{name:/^Start service$|^Call & start$/});
    const blocker=async (n,reason)=>{
      await expect(start(n)).toBeDisabled();
      await expect(start(n)).toHaveAccessibleDescription(reason);
      await expect(row(n).getByText(reason)).toBeVisible();
      expect(await row(n).evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    };
    await blocker(11,/on hold.*Resume the call/);
    await blocker(12,/Earlier reservations.*handled first/);
    await blocker(13,/before the reserved time/);
    await blocker(14,/Queue order isn’t available yet/);
    await expect(start(15)).toBeEnabled();

    current=rows.map(item=>item.id==='ordered'?{...item,ahead:0,version:2}:item);
    await page.getByRole('button',{name:'Refresh',exact:true}).click();
    await expect(start(12)).toBeEnabled();
    await expect(row(12).getByText(/Earlier reservations.*handled first/)).toHaveCount(0);
    await expect(start(13)).toBeDisabled();
    const action=start(12);
    await action.focus();
    const dismissed=page.waitForEvent('dialog').then(async dialog=>{
      expect(dialog.message()).toContain('WF-0012');
      await dialog.dismiss();
    });
    await page.keyboard.press('Enter');
    await dismissed;
    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
