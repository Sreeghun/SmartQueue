import {expect,test} from "@playwright/test";

for(const width of [320,390,1280]){
  test("kiosk check announces pending authority and keeps keyboard focus at "+width,async({page})=>{
    await page.setViewportSize({width,height:760});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2030-01-07T12:00:00Z"));
    const tenant={id:"synthetic-studio",name:"Synthetic Studio",role:"owner",timezone:"Asia/Kolkata",status:"active"};
    const session={session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,can_use_queue:true};
    const service={id:"synthetic-service",name:"Synthetic consultation",active:true};
    const lane={id:"synthetic-lane",service_id:service.id,business_date:"2030-01-07",status:"open",version:1};
    const calls=[];
    let held=null;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/queue/sessions/synthetic-lane/kiosk"){
        expect(req.headers()["x-tenant-id"]).toBe(tenant.id);
        expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
        calls.push(req.method());
        if(calls.length===1)return route.fulfill({json:{enabled:true,expires_at:"2030-01-07T12:10:00Z"}});
        if(held)await held;
        if(calls.length<=3)return route.fulfill({status:503,json:{}});
        return route.fulfill({json:{enabled:false,expires_at:null}});
      }
      const data={
        "/auth/web/session":session,"/tenants":{items:[tenant]},"/services":{items:[service]},"/queue/sessions":[lane],
      };
      return route.fulfill({json:data[path]??[]});
    });
    await page.goto("/queue");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    await page.getByText("Service queue sessions",{exact:true}).click();
    await page.getByText("Walk-in kiosk",{exact:true}).click();
    const panel=page.locator("details").filter({has:page.getByText("Walk-in kiosk",{exact:true})}).last();
    const check=panel.getByRole("button",{name:"Check kiosk",exact:true});
    const expiry=panel.getByText(/Link expires/);
    await check.focus();await page.keyboard.press("Enter");
    await expect(expiry).toBeVisible();
    for(let round=0;round<2;round++){
      let release;
      held=new Promise(resolve=>{release=resolve;});
      const prior=calls.length;
      await page.keyboard.press("Enter");
      await expect.poll(()=>calls.length).toBe(prior+1);
      await expect(panel.getByRole("status")).toHaveText("Checking kiosk status…");
      await expect(expiry).toHaveCount(0);
      await expect(check).toBeFocused();
      await expect(check).toBeDisabled();
      await page.keyboard.press("Enter");
      expect(calls).toHaveLength(prior+1);
      release();
      held=null;
      await expect(panel.getByRole("alert")).toContainText("Could not check the kiosk.");
      await expect(check).toBeFocused();
      await expect(check).toBeEnabled();
      await expect(panel.getByRole("button",{name:"Enable kiosk"})).toBeDisabled();
    }
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("status")).toHaveText("Kiosk check-in is off.");
    await expect(check).toBeFocused();
    await expect(panel.getByRole("button",{name:"Enable kiosk"})).toBeEnabled();
    await expect(panel.getByRole("link",{name:"Open kiosk"})).toHaveCount(0);
    expect(calls).toEqual(["GET","GET","GET","GET"]);
  });
}
