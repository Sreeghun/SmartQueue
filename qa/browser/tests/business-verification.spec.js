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
    await expect(panel.getByRole("status")).toHaveText("Request received. Your business is not verified.");
    expect(writes).toBe(1);
    await panel.screenshot({path:testInfo.outputPath("verification-request.png"),animations:"disabled"});
    await page.reload();
    await expect(panel.getByRole("status")).toHaveText("Request received. Your business is not verified.");
    expect(writes).toBe(1);
  });
}
