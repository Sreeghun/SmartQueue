import {expect,test} from "@playwright/test";

const id="38cf6bda-93f9-464c-bd27-3f9a6c97feb0", other="38cf6bda-93f9-464c-bd27-3f9a6c97feb1";
const when="2030-01-07T08:00:00+05:30";
for(const [width,role] of [[320,"owner"],[390,"manager"],[1280,"owner"]]){
  test("private photo review checks photo identity before accepting receipts at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    await page.emulateMedia({reducedMotion:"reduce"});
    const tenant="synthetic-studio",writes=[];
    const pending={id,processing:"ready",review:"pending",revision:0,reviewed_at:null};
    const rejected={id,processing:"ready",review:"rejected",revision:1,reviewed_at:when};
    let receipt={...pending,id:other};
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[{id:tenant,name:"Synthetic studio",role,timezone:"UTC",status:"active"}]}});
      if(path==="/services")return route.fulfill({json:{items:[]}});
      if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested",submitted_at:null}});
      if(path==="/businesses/"+tenant+"/profile")return route.fulfill({json:{description:"Sample studio",locality:"Test locality"}});
      if(path==="/business-media")return route.fulfill({json:[{
        id,purpose:"gallery",content_type:"image/png",byte_count:64,status:"quarantined",created_at:when,
      }]});
      if(path==="/business-media/"+id+"/review"){
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
        expect(req.headers()["x-tenant-id"]).toBe(tenant);
        if(req.method()==="POST"){
          writes.push(req.postDataJSON());
          receipt=rejected;
          // Simulate a successful write whose response cannot be trusted.
          return route.fulfill({json:{...rejected,review:"approved"}});
        }
        return route.fulfill({json:receipt});
      }
      if(req.method()!=="GET")writes.push({unexpected:path});
      return route.fulfill({json:[]});
    });
    await page.goto("/operations?tab=business-profile");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    await page.getByText("Private business photos",{exact:true}).click();
    await page.getByRole("button",{name:"Review gallery photo 1"}).click();
    const panel=page.getByRole("region",{name:"Private scan and review"});
    const refresh=panel.getByRole("button",{name:"Refresh scan status"});
    const reject=panel.getByRole("button",{name:"Reject photo",exact:true});
    await expect(panel.getByRole("alert")).toContainText("Could not load scan status");
    await expect(reject).toHaveCount(0);
    receipt=pending;
    await refresh.focus();await page.keyboard.press("Enter");
    await expect(reject).toBeEnabled();
    await reject.focus();await page.keyboard.press("Enter");
    const confirmation=panel.getByRole("button",{name:"Confirm: Reject photo"});
    await confirmation.focus();await page.keyboard.press("Enter");
    await expect(panel.getByRole("alert")).toContainText("Review could not be confirmed");
    await expect(confirmation).toHaveCount(0);
    await expect(panel.getByRole("button",{name:"Revoke approval"})).toHaveCount(0);
    await expect(panel.getByText("Approved privately",{exact:false})).toHaveCount(0);
    expect(writes).toEqual([{decision:"reject",expected_revision:0}]);
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await panel.getByRole("alert").evaluate(node=>node.scrollIntoView({block:"center"}));
    await page.screenshot({path:info.outputPath("photo-receipt-"+width+".png"),animations:"disabled"});
    await refresh.focus();await page.keyboard.press("Enter");
    await expect(panel.getByText("Verified preview ready · Rejected",{exact:true})).toBeVisible();
    await expect(reject).toHaveCount(0);
    expect(writes).toEqual([{decision:"reject",expected_revision:0}]);
  });
}
