import {expect,test} from "@playwright/test";

for(const role of ["owner","manager"]){
  test("professional verification panel is safe for "+role,async({page},info)=>{
    test.skip(process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI!=="1","Requires isolated local test mode.");
    const id="1256e68b-e3e3-4d1d-8222-221154b74126";
    let reads=0,writes=0;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"local-verification-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[{
        id:"local-verification-tenant",name:"Synthetic studio",role,timezone:"UTC",status:"active",
      }]}});
      if(path==="/schedule/professionals")return route.fulfill({json:[{id,name:"Synthetic professional"}]});
      if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested"}});
      if(path==="/professionals/"+id+"/test-verification-request"){
        expect(req.headers()["x-winterfell-session"]).toBe("local-verification-session");
        expect(req.headers()["x-tenant-id"]).toBe("local-verification-tenant");
        if(req.method()==="POST"){
          expect(req.postDataJSON()).toEqual({attested:true});
          writes++;
        }else reads++;
        return route.fulfill({json:{status:writes?"requested":"not_requested"}});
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
    await panel.screenshot({path:info.outputPath("professional-test-request.png"),animations:"disabled"});
  });
}
