import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`last branch hours require an explicit draft acknowledgment at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'hours-unlist-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'hours-unlist-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_queue:true,can_use_operations:true};
    const branch={id:'11111111-1111-4111-8111-111111111111',name:'Sample Branch With Extended Name',active:true,
      timezone:tenant.timezone,version:2,opening_hours:[{weekday:0,opens_at:'09:00',closes_at:'12:00'}]};
    const unlisted={...branch,id:'22222222-2222-4222-8222-222222222222',name:'Sample Unlisted Branch',opening_hours:[]};
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services'||p==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
      if(p==='/branches')return route.fulfill({json:{items:[branch,unlisted],next_cursor:null}});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=locations');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const inventory=page.locator('#locations-inventory');
    await inventory.locator('summary').first().click();
    const card=inventory.locator('article').filter({has:page.getByRole('heading',{name:branch.name,exact:true})});
    await card.getByText('Branch opening hours',{exact:true}).click();
    const form=card.getByRole('form',{name:'Opening hours for '+branch.name});
    const monday=form.getByRole('checkbox',{name:'List Monday hours'});
    const acknowledge=form.getByRole('checkbox',{name:'Unlist all opening hours for this branch'});
    const save=form.getByRole('button',{name:'Save branch opening hours'});
    await expect(monday).toBeChecked();
    await expect(acknowledge).toHaveCount(0);
    await monday.focus();
    await page.keyboard.press('Space');
    await expect(monday).not.toBeChecked();
    await expect(monday).toBeFocused();
    await expect(save).toBeDisabled();
    await expect(acknowledge).toHaveAccessibleDescription(/remove all public opening hours.*appointments and staff schedules won’t change/);
    await page.keyboard.press('Enter');
    expect(writes).toEqual([]);

    await acknowledge.focus();
    await page.keyboard.press('Space');
    await expect(acknowledge).toBeChecked();
    await expect(acknowledge).toBeFocused();
    await expect(save).toBeEnabled();
    expect(writes).toEqual([]);
    await monday.focus();
    await page.keyboard.press('Space');
    await expect(acknowledge).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(acknowledge).not.toBeChecked();
    await expect(save).toBeDisabled();

    const neighbor=inventory.locator('article').filter({has:page.getByRole('heading',{name:unlisted.name,exact:true})});
    await neighbor.getByText('Branch opening hours',{exact:true}).click();
    await expect(neighbor.getByText(/Choose a day and enter its opening and closing times/)).toBeVisible();
    await expect(neighbor.getByRole('checkbox',{name:'Unlist all opening hours for this branch'})).toHaveCount(0);
    const box=await acknowledge.locator('..').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await inventory.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(writes).toEqual([]);
  });
}
