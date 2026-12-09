import {expect,test} from "@playwright/test";

for(const role of ["owner","manager"]){
  test(role+" business verification controls follow role and attestation",async({page}, testInfo)=>{
    let requested=false, writes=0;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(), url=new URL(req.url());
      const path=url.pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[{
        id:"synthetic-studio",name:"Synthetic studio",role,timezone:"UTC",status:"active",
      }]}});
      if(path==="/business-verification/request"){
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        expect(req.headers()["x-tenant-id"]).toBe("synthetic-studio");
        if(req.method()==="POST"){
          expect(req.postDataJSON()).toEqual({attested:true});
          writes++;
          requested=true;
        }
        return route.fulfill({json:{status:requested?"requested":"not_requested",submitted_at:null}});
      }
      if(path==="/services")return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/operations?tab=business-profile");
    await expect(page.getByLabel("Active business")).toHaveValue("synthetic-studio");
    const panel=page.getByRole("region",{name:"Business verification"});
    if(role==="manager"){
      await expect(panel).toHaveCount(0);
      expect(writes).toBe(0);
      return;
    }
    const submit=panel.getByRole("button",{name:"Request verification"});
    await expect(submit).toBeDisabled();
    await panel.getByRole("checkbox",{name:"I confirm that this business’s details are accurate."}).check();
    await submit.click();
    await expect(panel.getByRole("status").filter({hasText:"Request received."})).toHaveText("Request received. Your business is not verified.");
    expect(writes).toBe(1);
    await panel.screenshot({path:testInfo.outputPath("verification-request.png"),animations:"disabled"});
    await page.reload();
    await expect(panel.getByRole("status").filter({hasText:"Request received."})).toHaveText("Request received. Your business is not verified.");
    expect(writes).toBe(1);
  });
}

test("owner sees only valid local test outcomes and can refresh", async ({page}, testInfo) => {
  test.skip(process.env.SMARTQUEUE_VERIFY_LOCAL_BUSINESS_RESULT !== "1", "Requires the opt-in local development build.");
  let result = null, evidence = null;
  await page.route("**/api/v1/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname.replace("/api/v1", "");
    if (path === "/auth/web/session") return route.fulfill({json:{
      session_id:"synthetic-session", expires_at:"2099-01-01T00:00:00Z", can_use_operations:true,
    }});
    if (path === "/tenants") return route.fulfill({json:{items:[{
      id:"synthetic-studio", name:"Synthetic studio", role:"owner", timezone:"UTC", status:"active",
    }]}});
    if (path === "/business-verification/request") return route.fulfill({json:{status:"requested",submitted_at:null}});
    if (path === "/business-verification/test-evidence") {
      expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
      expect(req.headers()["x-tenant-id"]).toBe("synthetic-studio");
      if (req.method() === "POST") {
        expect(req.postDataJSON()).toEqual({registry_reference:"TEST-ABC12345"});
        evidence = {registry_reference:"TEST-ABC12345"};
        return route.fulfill({json:evidence});
      }
      return route.fulfill({json:{evidence}});
    }
    if (path === "/business-verification/test-result") {
      expect(req.method()).toBe("GET");
      expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
      expect(req.headers()["x-tenant-id"]).toBe("synthetic-studio");
      return route.fulfill({json:{result}});
    }
    if (path === "/services") return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/operations?tab=business-profile");
  const form = page.getByRole("group", {name:"Synthetic verification evidence"});
  const record = form.getByRole("button", {name:"Record test reference"});
  await expect(record).toBeDisabled();
  await form.getByLabel("Synthetic registry reference").fill("TEST-ABC12345");
  await record.click();
  await expect(form.getByRole("status")).toHaveText("Reference recorded: TEST-ABC12345");
  await form.screenshot({path:testInfo.outputPath("test-evidence-receipt.png"),animations:"disabled"});
  const group = page.getByRole("group", {name:"Local verification test result"});
  await expect(group.getByRole("status")).toHaveText("No test decision recorded.");
  result = {decision:"approved",reason:"details_mismatch"};
  const refresh = group.getByRole("button", {name:"Refresh test decision"});
  await refresh.click();
  await expect(group.getByRole("alert")).toHaveText("Could not confirm the test decision.");
  result = {decision:"approved",reason:"details_confirmed"};
  await refresh.click();
  await expect(group.getByRole("status")).toHaveText("Test approved: details confirmed.");
  await expect(group.getByText("This test result does not verify your business publicly.")).toBeVisible();
  await group.screenshot({path:testInfo.outputPath("private-test-verification-outcome.png"),animations:"disabled"});
  result = {decision:"rejected",reason:"insufficient_evidence"};
  await refresh.click();
  await expect(group.getByRole("status")).toHaveText("Test rejected: insufficient evidence.");
});
