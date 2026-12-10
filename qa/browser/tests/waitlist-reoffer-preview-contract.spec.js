import {expect,test} from "@playwright/test";

for(const width of [320,390,768,1280]){
  test("automatic replacement requires a valid fresh eligible preview at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2030-01-07T08:00:00Z"));
    const tenant="synthetic-studio",slot={
      id:"synthetic-slot",tenant_id:tenant,service:"Synthetic consultation",professional:"Synthetic specialist",
      branch_name:"Hanamkonda Outpatient West Wing",starts_at:"2030-01-07T11:00:00Z",timezone:"UTC",
      allocation:"appointment",published:true,available:true,
    };
    const eligibility=[
      {status:"eligible",expired_offers:1,other_closed_offers:0,history_capped:false},
      {status:"eligible",expired_offers:1,other_closed_offers:0},
      {status:"eligible",expired_offers:101,other_closed_offers:0,history_capped:false},
      {status:"eligible",expired_offers:1,other_closed_offers:0,history_capped:false},
    ];
    let previews=0;const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
      if(path==="/appointment-waitlist/staff/offers/preview"){
        expect(req.method()).toBe("GET");
        expect(req.headers()["x-tenant-id"]).toBe(tenant);
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        expect(url.searchParams.get("slot_id")).toBe(slot.id);
        return route.fulfill({json:eligibility[previews++]});
      }
      if(path==="/appointment-waitlist/staff/offers"&&req.method()==="POST"){
        writes.push(req.postDataJSON());
        expect(req.headers()["x-tenant-id"]).toBe(tenant);
        expect(req.headers()["idempotency-key"]).toBeTruthy();
        return route.fulfill({status:409,json:{code:"SLOT_UNAVAILABLE",message:"Synthetic slot was taken."}});
      }
      if(req.method()!=="GET")writes.push({unexpected:path});
      const data={
        "/auth/web/session":{session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true},
        "/tenants":{items:[{id:tenant,name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"}]},
        "/services":{items:[]},
        "/schedule/catalog":[slot],
        "/appointment-waitlist/staff":{items:[]},
      }[path];
      return route.fulfill({json:data??[]});
    });
    await page.goto("/operations?tab=waitlist");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    const panel=page.getByRole("region",{name:"Offer an appointment from the waitlist"});
    const preview=panel.getByRole("button",{name:"Preview next eligible offer"});
    const issue=panel.getByRole("button",{name:"Create temporary offer"});
    const consent=panel.getByRole("checkbox",{name:"Allow one automatic replacement offer"});
    await panel.getByRole("button",{name:"Load available slots"}).click();
    await panel.getByLabel("Appointment slot").selectOption(slot.id);
    await expect(consent).toHaveCount(0);
    await preview.click();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await preview.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toContainText("Preview unavailable");
    await expect(consent).toHaveCount(0);
    await expect(issue).toBeDisabled();
    await preview.click();
    await expect(panel.getByRole("alert")).toContainText("Preview unavailable");
    await expect(consent).toHaveCount(0);
    await expect(issue).toBeDisabled();
    expect(writes).toEqual([]);
    await preview.click();
    await expect(consent).not.toBeChecked();
    await expect(panel.getByText(/No automatic booking, notification, or further replacement/)).toBeVisible();
    await consent.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("waitlist-reoffer-"+width+".png"),animations:"disabled"});
    await consent.check();
    await issue.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toContainText("This slot is no longer available");
    expect(writes).toEqual([{slot_id:slot.id,auto_reoffer:true}]);
    expect(previews).toBe(4);
  });
}
