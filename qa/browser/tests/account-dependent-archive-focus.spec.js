import {expect,test} from "@playwright/test";

for(const width of [320,390])test("confirmed dependent archive preserves keyboard position at "+width+"px",async({page})=>{
  await page.setViewportSize({width,height:730});
  await page.emulateMedia({reducedMotion:"reduce"});
  const profile={id:"00000000-0000-4000-8000-000000000001",name:"Synthetic family member with a long display name"};
  const session={session_id:"local-test-session",user_id:"synthetic-account",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,can_use_queue:false};
  let writes=0,finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents/"+profile.id)){
      expect(req.method()).toBe("DELETE");writes+=1;await pending;return route.fulfill({status:204});
    }
    if(path.endsWith("/account/dependents"))return route.fulfill({json:{items:[profile]}});
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[],next_cursor:null}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/account#dependents");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    const panel=page.locator("#dependents");
    await panel.locator("summary").press("Enter");
    await panel.getByRole("button",{name:"Archive "+profile.name}).press("Enter");
    await expect(panel.getByRole("button",{name:"Keep profile"})).toBeFocused();
    const confirm=panel.getByRole("button",{name:"Confirm archive"});
    await confirm.press("Enter");
    await expect.poll(()=>writes).toBe(1);
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    if(width===390)await panel.locator("summary").focus();
    finish();
    const receipt=panel.getByRole("status");
    await expect(receipt).toHaveText("Profile archived. Existing appointments were not changed.");
    await expect(width===320?receipt:panel.locator("summary")).toBeFocused();
    await expect(panel.getByText("No active dependent profiles.")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toBe(1);
  }finally{finish();await page.unrouteAll({behavior:"wait"});}
});
