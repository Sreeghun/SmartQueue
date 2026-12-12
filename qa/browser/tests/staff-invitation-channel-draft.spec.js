import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`staff invitation keeps its role while switching identity channels at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const tenant={id:'invitation-guide-studio',name:'Sample Studio',role:'owner',status:'active',timezone:'Asia/Kolkata'};
    const session={session_id:'invitation-guide-session',user_id:'owner',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const writes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),p=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')writes.push(p);
      if(p==='/auth/web/session')return route.fulfill({json:session});
      if(p==='/tenants')return route.fulfill({json:{items:[tenant]}});
      if(p==='/services')return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=staff-access');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const panel=page.locator('#staff-access');
    const channel=panel.getByLabel('Identity channel');
    const identity=panel.getByRole('textbox',{name:'Staff identity'});
    const role=panel.getByLabel('Staff role');
    const create=panel.getByRole('button',{name:'Create invitation'});
    await expect(create).toBeEnabled();
    await expect(channel).toHaveAccessibleDescription('Changing the channel clears the identity field.');
    await expect(role).toHaveAccessibleDescription(/Receptionists handle bookings/);
    await expect(identity).toHaveAttribute('inputmode','email');
    await expect(identity).toHaveAccessibleDescription(/exact email address/);
    await identity.fill('synthetic@example.test');
    await role.selectOption('counter_staff');
    await expect(role).toHaveAccessibleDescription(/only their assigned stations.*After they accept/);
    await expect(identity).toHaveValue('synthetic@example.test');

    await channel.focus();
    await page.keyboard.press('ArrowDown');
    await expect(channel).toHaveValue('sms');
    await expect(channel).toBeFocused();
    await expect(identity).toHaveValue('');
    await expect(identity).toHaveAttribute('inputmode','tel');
    await expect(identity).toHaveAccessibleDescription(/phone number used to sign in.*country code/);
    await expect(role).toHaveValue('counter_staff');
    await identity.fill('synthetic@example.test');
    expect(await identity.evaluate(input=>input.validity.patternMismatch)).toBe(true);
    await create.focus();
    await page.keyboard.press('Enter');
    await expect(identity).toBeFocused();
    expect(writes).toEqual([]);
    await identity.fill('+12025550123');
    expect(await identity.evaluate(input=>input.validity.valid)).toBe(true);
    await channel.focus();
    await page.keyboard.press('ArrowUp');
    await expect(channel).toHaveValue('email');
    await expect(channel).toBeFocused();
    await expect(identity).toHaveValue('');
    await expect(identity).not.toHaveAttribute('pattern');
    await expect(role).toHaveValue('counter_staff');
    await role.selectOption('manager');
    await expect(role).toHaveAccessibleDescription(/Managers manage services and availability.*does not grant ownership/);
    expect(writes).toEqual([]);
    const box=await create.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
