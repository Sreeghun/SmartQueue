import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`the staff profile editor recovers verified saved details in place at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'profile-recovery-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'profile-recovery-session',user_id:'staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const info={id:tenant.id,name:tenant.name,category:'salon',timezone:tenant.timezone,
      description:'Saved sample business description.',locality:'Saved sample locality',rating:null,rating_count:0,
      opening_hours:[{weekday:1,opens_at:'10:00',closes_at:'15:00'}]};
    const writes=[];
    let reads=0,release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      if(p==='/businesses/'+tenant.id+'/profile'){
        if(++reads===1)return route.fulfill({status:503,json:{message:'Temporary fixture outage.'}});
        if(reads===2){await held;return route.fulfill({json:{...info,description:null}});}
        return route.fulfill({json:info});
      }
      if(p==='/branches'||p==='/resources')return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=business-profile');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#business-profile');
    const retry=panel.getByRole('button',{name:'Retry public profile'});
    const publish=panel.getByRole('button',{name:'Publish details'});
    const description=panel.getByLabel('Business description');
    const locality=panel.getByLabel('Public locality');
    const error=panel.getByRole('alert');
    await expect(error).toContainText('Could not load the saved public profile.');
    await expect(publish).toBeDisabled();
    await expect(description).toBeDisabled();
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect.poll(()=>reads).toBe(2);
    await expect(panel.getByRole('status')).toHaveText('Checking saved public profile.');
    await expect(retry).toBeFocused();
    await expect(retry).toBeDisabled();
    await page.keyboard.press('Enter');
    expect(writes).toEqual([]);
    release();
    await expect(error).toContainText('Could not load the saved public profile.');
    await expect(publish).toBeDisabled();
    await expect(description).toHaveValue('');
    await expect(locality).toHaveValue('');
    await expect(retry).toBeFocused();
    expect(reads).toBe(2);
    const box=await retry.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);

    await page.keyboard.press('Enter');
    await expect(description).toBeFocused();
    await expect(description).toHaveValue(info.description);
    await expect(locality).toHaveValue(info.locality);
    await expect(retry).toHaveCount(0);
    await expect(error).toHaveCount(0);
    await expect(publish).toBeEnabled();
    await panel.getByText('Listed opening hours',{exact:true}).click();
    await expect(panel.getByLabel('Tuesday opens')).toHaveValue('10:00');
    await expect(panel.getByLabel('Tuesday closes')).toHaveValue('15:00');
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(reads).toBe(3);
    expect(writes).toEqual([]);
  });
}
