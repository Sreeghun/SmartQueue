import {expect,test} from "@playwright/test";

const photo="38cf6bda-93f9-464c-bd27-3f9a6c97feb0";
const tenant="synthetic-studio";
for(const width of [320,390])test("stalled private scan status requires explicit recheck at "+width,async({page},info)=>{
  await page.clock.install();
  await page.setViewportSize({width,height:820});
  await page.emulateMedia({reducedMotion:"reduce"});
  let reads=0;
  const writes=[];
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const status=(processing)=>({id:photo,processing,review:"pending",revision:0,reviewed_at:null});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    if(req.method()!=="GET")writes.push(path);
    if(path==="/auth/web/session")return route.fulfill({json:{
      session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,
    }});
    if(path==="/tenants")return route.fulfill({json:{items:[{id:tenant,name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"}]}});
    if(path==="/services")return route.fulfill({json:{items:[]}});
    if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested",submitted_at:null}});
    if(path==="/businesses/"+tenant+"/profile")return route.fulfill({json:{description:"Sample studio",locality:"Test locality"}});
    if(path==="/business-media")return route.fulfill({json:[{
      id:photo,purpose:"gallery",content_type:"image/png",byte_count:64,status:"quarantined",created_at:"2030-01-07T08:00:00Z",
    }]});
    if(path==="/business-media/"+photo+"/review"){
      expect(req.headers()["x-winterfell-session"]).toBe("synthetic-session");
      expect(req.headers()["x-tenant-id"]).toBe(tenant);
      if(++reads===1){await wait;await route.fulfill({json:status("queued")}).catch(()=>{});return;}
      return route.fulfill({json:status("ready")});
    }
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/operations?tab=business-profile");
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    await page.getByText("Private business photos",{exact:true}).click();
    const origin=page.getByRole("button",{name:"Review gallery photo 1"});
    await origin.focus();
    await page.keyboard.press("Enter");
    const panel=page.getByRole("region",{name:"Private scan and review"});
    await expect(panel.getByRole("heading")).toBeFocused();
    await expect.poll(()=>reads).toBe(1);
    await expect(panel.getByRole("status")).toHaveText("Loading scan status.");
    const refresh=panel.getByRole("button",{name:"Refresh scan status"});
    await expect(refresh).toBeDisabled();
    await page.clock.fastForward(10_050);
    const alert=panel.getByRole("alert");
    await expect(alert).toContainText("The scan status check timed out");
    await expect(refresh).toBeEnabled();
    await expect(panel.getByRole("button",{name:"Open verified preview"})).toHaveCount(0);
    expect(reads).toBe(1);
    await expect.poll(()=>panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1)).toBe(true);
    await alert.screenshot({path:info.outputPath("private-photo-timeout.png"),animations:"disabled"});
    await refresh.focus();
    await page.keyboard.press("Enter");
    await expect(panel.getByText("Verified preview ready · Not reviewed",{exact:true})).toBeVisible();
    await expect(refresh).toBeFocused();
    release();
    await expect(panel.getByText("Waiting for scan",{exact:false})).toHaveCount(0);
    const close=panel.getByRole("button",{name:"Close review"});
    await close.focus();await page.keyboard.press("Enter");
    await expect(origin).toBeFocused();
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  }finally{release();}
});
