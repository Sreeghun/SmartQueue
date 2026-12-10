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
        return route.fulfill({json:{status:requested?"requested":"not_requested",submitted_at:requested?"2026-12-10T15:30:00.123456+05:30":null}});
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
    if (path === "/business-verification/request") return route.fulfill({json:{status:"requested",submitted_at:"2026-12-10T15:30:00.123456+05:30"}});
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

for (const width of [320, 390]) {
  test("verification request recovery at " + width, async ({page}, testInfo) => {
    await page.setViewportSize({width, height: 800});
    await page.emulateMedia({reducedMotion: "reduce"});
    let reads = 0, writes = 0;
    let checkAgain, confirmRead;
    const retryPending = new Promise(resolve => { checkAgain = resolve; });
    const finalPending = new Promise(resolve => { confirmRead = resolve; });
    const receipt = {status:"requested",submitted_at:"2026-12-10T10:00:00Z"};
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace("/api/v1", "");
      if (path === "/auth/web/session") return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if (path === "/tenants") return route.fulfill({json:{items:[{
        id:"synthetic-studio",name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active",
      }]}});
      if (path === "/services" || path === "/branches" || path === "/resources") return route.fulfill({json:{items:[]}});
      if (path !== "/business-verification/request") return route.fulfill({json:[]});
      expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
      expect(req.headers()["x-tenant-id"]).toBe("synthetic-studio");
      if (req.method() === "POST") {
        expect(req.postDataJSON()).toEqual({attested:true});
        writes++;
        return route.fulfill({json:writes === 1
          ? {status:"requested",submitted_at:"2026-02-31T10:00:00Z"} : {}});
      }
      reads++;
      if (reads === 1) return route.fulfill({json:[]});
      if (reads === 3) await retryPending;
      if (reads === 4) {
        await finalPending;
        return route.fulfill({json:receipt});
      }
      return route.fulfill({json:{status:"not_requested",submitted_at:null}});
    });
    await page.goto("/operations?tab=business-profile");
    const panel = page.getByRole("region", {name:"Business verification"});
    const retry = panel.getByRole("button", {name:"Check request status"});
    const attestation = panel.getByRole("checkbox");
    const submit = panel.getByRole("button", {name:"Request verification"});
    await expect(panel.getByRole("alert")).toHaveText("Could not load the verification request. Try again.");
    await expect(attestation).toHaveCount(0);
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(attestation).toBeFocused();
    await expect(submit).toBeDisabled();
    await attestation.check();
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toHaveText("The request could not be confirmed. Check its status before trying again.");
    await expect(retry).toBeFocused();
    await expect(attestation).toHaveCount(0);
    expect(writes).toBe(1);
    await panel.screenshot({path:testInfo.outputPath("verify-recovery-" + width + ".png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    const checking = panel.getByRole("button", {name:"Checking request status…"});
    await expect(checking).toBeFocused();
    await expect(checking).toBeDisabled();
    await page.keyboard.press("Enter");
    checkAgain();
    await expect(attestation).toBeFocused();
    await expect(attestation).not.toBeChecked();
    await expect(submit).toBeDisabled();
    expect(writes).toBe(1);
    await attestation.check();
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(checking).toBeFocused();
    await page.getByLabel("Active business").focus();
    confirmRead();
    await expect(panel.getByRole("status").filter({hasText:"Request received."})).toBeVisible();
    await expect(page.getByLabel("Active business")).toBeFocused();
    expect(reads).toBe(4);
    expect(writes).toBe(2);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
}
