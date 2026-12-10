import {expect,test} from "@playwright/test";

for(const width of [320,390,768,1280]){
  test("equipment disruption cannot use stale inventory after refresh at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:"reduce"});
    const tenant="synthetic-studio";
    const writes=[];
    let outage=false;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
      if(req.method()!=="GET"){
        writes.push({path,body:req.postDataJSON()});
        return route.fulfill({status:409,json:{message:"Synthetic fixture does not record disruptions."}});
      }
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[{id:tenant,name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"}]}});
      if(path==="/branches")return route.fulfill({json:{items:[{id:"branch-west",name:"Sample Outpatient West Branch",active:true}],next_cursor:null}});
      if(path==="/resources"){
        expect(url.searchParams.get("branch_id")).toBe("branch-west");
        expect(req.headers()["x-tenant-id"]).toBe(tenant);
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        return outage?route.fulfill({status:503,json:{}}):route.fulfill({json:{
          items:[{id:"scanner",name:"Sample diagnostic scanner",active:true}],next_cursor:null,
        }});
      }
      if(path==="/schedule/disruptions")return route.fulfill({json:{items:[],has_more:false}});
      if(path==="/services")return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/operations?tab=reservations");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    await page.getByText("Disruption tracker",{exact:true}).click();
    const panel=page.locator("details").filter({has:page.getByText("Disruption tracker",{exact:true})});
    await panel.getByLabel("Disruption reason").selectOption("equipment_failure");
    const branch=panel.getByRole("combobox",{name:"Branch",exact:true});
    await branch.selectOption("branch-west");
    const equipment=panel.getByRole("combobox",{name:"Equipment"});
    await equipment.selectOption("scanner");
    const start=panel.getByLabel("Disruption start"),end=panel.getByLabel("Disruption end");
    await start.fill("2030-01-07T10:00");
    await end.fill("2030-01-07T12:00");
    const submit=panel.getByRole("button",{name:"Record disruption"});
    await expect(submit).toBeEnabled();
    outage=true;
    await panel.getByRole("button",{name:"Refresh disruptions"}).click();
    await expect(panel.getByRole("alert")).toContainText("Equipment could not be loaded");
    await expect(equipment).toBeDisabled();
    await expect(equipment.locator("option")).toHaveCount(1);
    await expect(submit).toBeDisabled();
    await expect(branch).toHaveValue("branch-west");
    await expect(start).toHaveValue("2030-01-07T10:00");
    await expect(end).toHaveValue("2030-01-07T12:00");
    expect(writes).toEqual([]);
    const retry=panel.getByRole("button",{name:"Retry equipment"});
    await retry.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("disruption-inventory-"+width+".png"),animations:"disabled"});
    outage=false;
    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(equipment).toBeEnabled();
    await expect(equipment).toHaveValue("");
    await expect(submit).toBeDisabled();
    await equipment.selectOption("scanner");
    await expect(submit).toBeEnabled();
    expect(writes).toEqual([]);
  });
}
