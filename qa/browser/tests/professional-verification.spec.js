import {expect,test} from "@playwright/test";

for(const role of ["owner","manager"]){
  test("professional verification panel is safe for "+role,async({page},info)=>{
    test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=="1","Requires isolated local test mode.");
    const id="1256e68b-e3e3-4d1d-8222-221154b74126";
    let reads=0,writes=0,evidenceWrites=0;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"local-verification-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[{
        id:"local-verification-tenant",name:"Synthetic studio",role,timezone:"UTC",status:"active",
      }]}});
      if(path==="/schedule/professionals")return route.fulfill({json:[{id,name:"Synthetic professional"}]});
      if(path==="/businesses/local-verification-tenant/profile")return route.fulfill({json:{description:"Sample studio",locality:"Test locality"}});
      if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested",submitted_at:null}});
      if(path==="/professionals/"+id+"/test-verification-request"){
        expect(req.headers()["x-winterfell-session"]).toBe("local-verification-session");
        expect(req.headers()["x-tenant-id"]).toBe("local-verification-tenant");
        if(req.method()==="POST"){
          expect(req.postDataJSON()).toEqual({attested:true});
          writes++;
        }else reads++;
        return route.fulfill({json:{status:writes?"requested":"not_requested",submitted_at:writes?"2026-12-09T06:00:00Z":null}});
      }
      if(path==="/professionals/"+id+"/test-verification-evidence"){
        expect(req.headers()["x-winterfell-session"]).toBe("local-verification-session");
        expect(req.headers()["x-tenant-id"]).toBe("local-verification-tenant");
        if(req.method()==="POST"){
          expect(req.postDataJSON()).toEqual({registry_reference:"TEST-DEMO0001"});
          evidenceWrites++;
        }
        return route.fulfill({json:evidenceWrites?{
          registry_reference:"TEST-DEMO0001",submitted_at:"2026-12-09T06:00:00Z",
        }:null});
      }
      if(path==="/professionals/"+id+"/test-verification-result"){
        expect(req.headers()["x-winterfell-session"]).toBe("local-verification-session");
        expect(req.headers()["x-tenant-id"]).toBe("local-verification-tenant");
        expect(req.method()).toBe("GET");
        return route.fulfill({json:{decision:"approved",reason:"details_confirmed",decided_at:"2026-12-09T06:00:00Z"}});
      }
      if(path==="/services")return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/operations?tab=business-profile");
    await expect(page.getByLabel("Active business")).toHaveValue("local-verification-tenant");
    const panel=page.getByRole("region",{name:"Professional verification test"});
    if(role==="manager"){
      await expect(panel).toHaveCount(0);
      expect(reads+writes).toBe(0);
      return;
    }
    const selector=panel.getByLabel("Professional for test request");
    await expect(selector.locator("option")).toHaveCount(2);
    expect(reads+writes).toBe(0);
    await selector.selectOption(id);
    const submit=panel.getByRole("button",{name:"Submit test request"});
    await expect(submit).toBeDisabled();
    await panel.getByRole("checkbox").check();
    await submit.click();
    await expect(panel.getByRole("status")).toHaveText("Test request recorded. This is not a public verification.");
    // Development Strict Mode can repeat the initial read; the owner action must write exactly once.
    expect(reads).toBeGreaterThanOrEqual(1);
    expect(writes).toBe(1);
    const input=panel.getByLabel("Synthetic registry reference");
    const record=panel.getByRole("button",{name:"Record test reference"});
    await input.fill("real-ID-123");
    await expect(record).toBeDisabled();
    await input.fill("TEST-DEMO0001");
    await record.click();
    await expect(panel.getByText("Test reference TEST-DEMO0001 recorded privately. No verification badge was issued.")).toBeVisible();
    expect(evidenceWrites).toBe(1);
    await panel.getByRole("button",{name:"Check private test decision"}).click();
    await expect(panel.getByText("Private test result: approved. No public badge was issued.")).toBeVisible();
    await panel.screenshot({path:info.outputPath("professional-test-evidence.png"),animations:"disabled"});
  });
}


test("professional reviewer queue clears data when reviewer access is lost",async({page},info)=>{
  test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=="1","Requires isolated local test mode.");
  let denied=false, writes=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"local-reviewer-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,
    }});
    if(path==="/platform/professional-verification/test-pending"){
      expect(req.headers()["x-winterfell-session"]).toBe("local-reviewer-session");
      expect(req.headers()["x-tenant-id"]).toBeUndefined();
      if(req.method()!=="GET")writes++;
      if(denied)return route.fulfill({status:403,json:{code:"PERMISSION_DENIED",message:"No grant."}});
      return route.fulfill({json:[{
        professional_id:"1256e68b-e3e3-4d1d-8222-221154b74126",tenant_id:"a86ac5ae-60f1-4d0e-890e-34e993bfc609",
        professional_name:"Synthetic independent professional",specialty:"Example specialty",business_name:"Synthetic other studio",
        submitted_at:"2026-12-09T06:00:00Z",registry_reference:null,
      }]});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/platform-professional-verification");
  const panel=page.getByRole("region",{name:"Synthetic professional requests"});
  const row=panel.getByRole("listitem");
  await expect(row).toContainText("Synthetic independent professional");
  await panel.screenshot({path:info.outputPath("professional-review-queue.png"),animations:"disabled"});
  denied=true;
  await panel.getByRole("button",{name:"Refresh professional requests"}).click();
  await expect(panel.getByRole("alert")).toHaveText("No permission to view professional test requests.");
  await expect(row).toHaveCount(0);
  expect(writes).toBe(0);
});

test("professional reviewer is disabled in the production build",async({page})=>{
  test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI==="1","Requires a production build.");
  const response=await page.goto("/platform-professional-verification");
  expect(response.status()).toBe(404);
  await expect(page.getByRole("heading",{name:"Professional verification review"})).toHaveCount(0);
});


test("reviewer records a private decision for the displayed test reference",async({page},info)=>{
  test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=="1","Requires isolated local test mode.");
  const tenant="a86ac5ae-60f1-4d0e-890e-34e993bfc609";
  const id="1256e68b-e3e3-4d1d-8222-221154b74126";
  const row={tenant_id:tenant,professional_id:id,business_name:"Example Hanamkonda Studio",
    professional_name:"Sample professional",specialty:"Styling",submitted_at:"2026-12-09T06:00:00Z",
    registry_reference:"TEST-DEMO0001"};
  let writes=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"local-reviewer-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,
    }});
    expect(req.headers()["x-winterfell-session"]).toBe("local-reviewer-session");
    expect(req.headers()["x-tenant-id"]).toBeUndefined();
    if(path==="/platform/professional-verification/test-pending")
      return route.fulfill({json:writes?[]:[row]});
    if(path==="/platform/professional-verification/"+tenant+"/"+id+"/test-decision"){
      expect(req.method()).toBe("POST");
      expect(req.postDataJSON()).toEqual({
        decision:"rejected",reason:"details_mismatch",registry_reference:"TEST-DEMO0001",
      });
      writes++;
      return route.fulfill({json:{decision:"rejected",reason:"details_mismatch",decided_at:"2026-12-09T06:00:00Z"}});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/platform-professional-verification");
  const card=page.getByRole("listitem").filter({hasText:row.business_name});
  await expect(card).toContainText(row.registry_reference);
  await card.getByRole("button",{name:"Review test request"}).click();
  await card.getByLabel("Decision reason").selectOption("details_mismatch");
  await card.screenshot({path:info.outputPath("professional-review-decision.png"),animations:"disabled"});
  await card.getByRole("button",{name:"Record test decision"}).click();
  await expect(page.getByText("Private test decision recorded: rejected. No badge was issued.")).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(writes).toBe(1);
});

test("owner cannot see or call the professional test UI in production",async({page})=>{
  test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI==="1","Requires a production build.");
  let requests=0;
  await page.route("**/api/v1/**",async route=>{
    const path=new URL(route.request().url()).pathname.replace("/api/v1","");
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
    }});
    if(path==="/tenants")return route.fulfill({json:{items:[
      {id:"synthetic-studio",name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"},
    ]}});
    if(path.includes("/test-verification-"))requests++;
    return route.fulfill({json:path==="/business-verification/request"?{status:"not_requested",submitted_at:null}:
      path==="/services"?{items:[]}:[]});
  });
  await page.goto("/operations?tab=business-profile");
  await expect(page.getByRole("button",{name:"Request verification"})).toBeVisible();
  await expect(page.getByRole("region",{name:"Professional verification test"})).toHaveCount(0);
  expect(requests).toBe(0);
});

for(const width of [320,390]){
  test("professional request recovers without a duplicate or stale write at "+width,async({page},info)=>{
    test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=="1","Requires isolated local test mode.");
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    const a="1256e68b-e3e3-4d1d-8222-221154b74126",b="1256e68b-e3e3-4d1d-8222-221154b74127";
    let writes=0,readsAfterWrite=0,allowRead;
    const wait=new Promise(resolve=>{allowRead=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[
        {id:"synthetic-studio",name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"},
      ]}});
      if(path==="/schedule/professionals")return route.fulfill({json:[
        {id:a,name:"Synthetic professional A"},{id:b,name:"Synthetic professional B"},
      ]});
      if(path.endsWith("/test-verification-evidence"))return route.fulfill({json:null});
      if(path.endsWith("/test-verification-request")){
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        expect(req.headers()["x-tenant-id"]).toBe("synthetic-studio");
        if(path.includes(b)){
          expect(req.method()).toBe("GET");
          return route.fulfill({json:{status:"details_changed",submitted_at:"2026-12-10T10:00:00Z"}});
        }
        if(req.method()==="POST"){
          expect(req.postDataJSON()).toEqual({attested:true});
          writes++;
          return route.fulfill({json:{status:"requested",submitted_at:"2026-02-31T10:00:00Z"}});
        }
        if(writes){
          readsAfterWrite++;
          if(writes===2)await wait;
        }
        return route.fulfill({json:{status:"not_requested",submitted_at:null}});
      }
      if(path==="/businesses/synthetic-studio/profile")return route.fulfill({json:{description:"Sample studio",locality:"Test locality"}});
      if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested",submitted_at:null}});
      return route.fulfill({json:["/services","/branches","/resources"].includes(path)?{items:[]}:[]});
    });
    await page.goto("/operations?tab=business-profile");
    const panel=page.getByRole("region",{name:"Professional verification test"});
    const selector=panel.getByLabel("Professional for test request"),attestation=panel.getByRole("checkbox");
    const submit=panel.getByRole("button",{name:"Submit test request"});
    const retry=panel.getByRole("button",{name:"Check test request status"});
    await selector.selectOption(a);
    await attestation.check();
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toHaveText("Request not confirmed. Check status before retrying.");
    await expect(retry).toBeFocused();
    await expect(attestation).toHaveCount(0);
    await panel.screenshot({path:info.outputPath("professional-request-retry-"+width+".png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(attestation).toBeFocused();
    await expect(attestation).not.toBeChecked();
    await expect(submit).toBeDisabled();
    expect(writes).toBe(1);
    expect(readsAfterWrite).toBe(1);
    await attestation.check();
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    const checking=panel.getByRole("button",{name:"Checking test request status…"});
    await expect(checking).toBeFocused();
    await expect(checking).toBeDisabled();
    await page.keyboard.press("Enter");
    await selector.selectOption(b);
    await expect(panel.getByRole("status")).toContainText("Details changed since the test request.");
    allowRead();
    await expect(attestation).toHaveCount(0);
    await expect(panel.getByRole("status")).toContainText("Details changed since the test request.");
    expect(writes).toBe(2);
    expect(readsAfterWrite).toBe(2);
    expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  });
}
