import {expect,test} from "@playwright/test";

const removed={id:"31883db4-e390-4d0c-9b74-20bee9a960ff",name:"Sample saved studio",category:"salon"};
const retained={...removed,id:"31883db4-e390-4d0c-9b74-20bee9a960fe",name:"Remaining sample studio"};
const session={session_id:"saved-timeout-session",user_id:"customer",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,can_use_queue:false};

for(const [width,font,stage] of [[320,200,"write"],[390,175,"verification"]]){
  test(`saved removal recovers after stalled ${stage} at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.install();
    const writes=[];
    let reads=0,release;
    const stalled=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:session});
      if(path==="/account/favorites"){
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        reads++;
        if(reads===1)return route.fulfill({json:[removed,retained]});
        if(reads===2&&stage==="verification")await stalled;
        return route.fulfill({json:[retained]}).catch(()=>{});
      }
      if(req.method()!=="GET"){
        writes.push([path,req.method(),req.postDataJSON(),req.headers()["x-winterfell-session"]]);
        if(stage==="write")await stalled;
        return route.fulfill({json:{saved:false}}).catch(()=>{});
      }
      if(path.startsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/account#saved-businesses");
    await page.addStyleTag({content:`html{font-size:${font}% !important;}`});
    const panel=page.getByRole("region",{name:"Saved businesses"});
    const remove=panel.getByRole("button",{name:`Remove ${removed.name} from saved businesses`});
    const refresh=panel.getByRole("button",{name:"Refresh saved businesses"});
    await expect(remove).toBeVisible();
    await remove.focus();
    await page.keyboard.press("Enter");
    const pending=stage==="write"?"Removing saved business…":"Business removed. Refreshing the remaining saved list…";
    await expect(panel.getByRole("status")).toHaveText(pending);
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-disabled","true");
    await expect.poll(()=>writes.length).toBe(1);
    await expect.poll(()=>reads).toBe(stage==="write"?1:2);
    await page.clock.fastForward(13_000);
    await expect(panel.getByRole("alert")).toHaveText(stage==="write"
      ?"Removal couldn’t be confirmed. Refresh the list before trying again."
      :"Business removed. The remaining saved list could not be loaded. Try refreshing.");
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-disabled","false");
    expect(reads).toBe(stage==="write"?1:2);
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("link",{name:`Open ${retained.name} profile`})).toBeVisible();
    release();
    await expect(remove).toHaveCount(0);
    await expect(refresh).toBeFocused();
    expect(reads).toBe(stage==="write"?2:3);
    expect(writes).toEqual([[`/account/favorites/${removed.id}`,"POST",{saved:false},session.session_id]]);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  });
}
