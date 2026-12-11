import {expect,test} from "@playwright/test";

for(const width of [320,390]){
  test("uncertain counter start requires a fresh read at "+width,async({page},info)=>{
    const tenant={id:"synthetic-studio",name:"Synthetic reception",role:"counter_staff",timezone:"UTC",status:"active"};
    const active={id:"synthetic-booking",number:482,version:2,status:"checked_in",
      starts_at:new Date(Date.now()-600000).toISOString()};
    const station={id:"synthetic-counter",name:"OutpatientReceptionRepresentativeCounter",service:"Synthetic consultation",
      session_id:"synthetic-lane",session_status:"open",waiting:1,active};
    const writes=[];
    let unavailable=false;
    let reads=0;
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        user_id:"synthetic-user",session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",
        can_use_operations:false,can_use_queue:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[tenant]}});
      if(path==="/queue/my-counters"){
        reads++;
        return unavailable
          ? route.fulfill({status:503,json:{code:"TEST_UNAVAILABLE",message:"Counter read unavailable. Try refreshing again."}})
          : route.fulfill({json:[station]});
      }
      if(req.method()==="PATCH"&&path==="/schedule/reception-bookings/"+active.id){
        writes.push(req.postDataJSON());
        active.status="serving";
        active.version++;
        unavailable=true;
        return width===320?route.abort("failed"):route.fulfill({status:503,json:{message:"Response missing"}});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("/queue");
    await page.addStyleTag({content:"html{font-size:175%!important}"});
    const start=page.getByRole("button",{name:"Start service"});
    await expect(start).toBeEnabled();
    await start.focus();
    await page.keyboard.press("Enter");
    const heading=page.getByRole("heading",{name:"Counter action not confirmed"});
    const recovery=page.getByRole("region",{name:"Counter action not confirmed"});
    const refresh=recovery.getByRole("button",{name:"Refresh counters"});
    await expect(heading).toBeFocused();
    await expect(start).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Complete service"})).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if(width===390)await recovery.screenshot({path:info.outputPath("counter-action-recovery.png"),animations:"disabled"});
    const beforeFailure=reads;
    await page.keyboard.press("Tab");
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({hasText:"Counter read unavailable"})).toBeVisible();
    expect(reads).toBe(beforeFailure+1);
    expect(writes).toEqual([{action:"start",expected_version:2}]);
    await expect(refresh).toBeFocused();
    unavailable=false;
    await page.keyboard.press("Enter");
    await expect(heading).toHaveCount(0);
    await expect(page.getByRole("heading",{name:"Your counters"})).toBeFocused();
    await expect(page.getByRole("status").filter({hasText:"Counter status refreshed"})).toBeVisible();
    await expect(page.getByRole("button",{name:"Complete service"})).toBeEnabled();
    await expect(start).toHaveCount(0);
    expect(writes).toEqual([{action:"start",expected_version:2}]);
  });
}
