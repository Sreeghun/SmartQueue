import {expect,test} from "@playwright/test";

for(const width of [320,390,768,1280]){
  test("equipment disruption cannot use stale inventory after refresh at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:"reduce"});
    const tenant="synthetic-studio";
    const writes=[];
    let outage=false, eastReads=0, releaseEast, heldResource=null, resourceReads=0;
    const eastResponse=new Promise(resolve=>{releaseEast=resolve;});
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
      if(path==="/branches")return route.fulfill({json:{items:[{id:"branch-west",name:"Sample Outpatient West Branch",active:true},{id:"branch-east",name:"Sample East Branch",active:true}],next_cursor:null}});
      if(path==="/resources"){
        expect(req.headers()["x-tenant-id"]).toBe(tenant);
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        if(url.searchParams.get("branch_id")==="branch-east"){
          eastReads++;
          await eastResponse;
          return route.fulfill({json:{items:[{id:"east-only",name:"East-only equipment",active:true}],next_cursor:null}});
        }
        expect(url.searchParams.get("branch_id")).toBe("branch-west");
        resourceReads++;
        if(heldResource)await heldResource;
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
    if(width===320||width===390){
      for(let round=0;round<2;round++){
        let release;
        heldResource=new Promise(resolve=>{release=resolve;});
        const expected=resourceReads+1;
        await retry.focus();
        await page.keyboard.press("Enter");
        await expect.poll(()=>resourceReads).toBe(expected);
        await expect(retry).toBeFocused();
        await expect(retry).toBeDisabled();
        await page.keyboard.press("Enter");
        expect(resourceReads).toBe(expected);
        release();
        heldResource=null;
        await expect(panel.getByRole("alert")).toContainText("Equipment could not be loaded");
        await expect(retry).toBeFocused();
        await expect(retry).toBeEnabled();
        await expect(equipment).toBeDisabled();
      }
    }
    outage=false;
    await retry.focus();
    if(width===390){
      let release;
      heldResource=new Promise(resolve=>{release=resolve;});
      const expected=resourceReads+1;
      await page.keyboard.press("Enter");
      await expect.poll(()=>resourceReads).toBe(expected);
      await start.focus();
      release();
      heldResource=null;
      await expect(start).toBeFocused();
    }else await page.keyboard.press("Enter");
    await expect(equipment).toBeEnabled();
    await expect(equipment).toHaveValue("");
    if(width===390)await expect(start).toBeFocused();
    else await expect(equipment).toBeFocused();
    await expect(submit).toBeDisabled();
    await equipment.selectOption("scanner");
    await expect(submit).toBeEnabled();
    if(width===390){
      await branch.selectOption("branch-east");
      await expect.poll(()=>eastReads).toBe(1);
      await branch.selectOption("branch-west");
      await expect(equipment).toBeEnabled();
      await expect(equipment).toHaveValue("");
      releaseEast();
      await expect(equipment.locator("option")).toHaveText(["Choose equipment","Sample diagnostic scanner"]);
      await expect(submit).toBeDisabled();
    }
    expect(writes).toEqual([]);
  });
}
