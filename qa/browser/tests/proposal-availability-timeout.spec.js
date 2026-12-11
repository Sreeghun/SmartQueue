import {expect,test} from "@playwright/test";

for(const width of [320, 390, 768]){
  test("proposal availability can recover from a stalled read at "+width+"px",async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:"reduce"});
    const day="2030-01-07",tenant="proposal-availability-fixture";
    await page.clock.install({time:new Date(day+"T08:00:00Z")});
    const common={tenant_id:tenant,timezone:"UTC",service_id:"cut",service:"Cut",professional_id:"stylist",
      allocation:"appointment",published:true,branch_name:"Sample branch"};
    const original={...common,id:"original",professional:"Original Stylist",starts_at:day+"T10:00:00Z",estimated_finish:day+"T10:30:00Z",available:false};
    const stale={...common,id:"stale",professional:"Stale Stylist",starts_at:day+"T11:00:00Z",estimated_finish:day+"T11:30:00Z",available:true};
    const fresh={...stale,id:"fresh",professional:"Fresh Stylist"};
    const booking={id:"sample-booking",token_number:94,slot:original,source:"self",status:"confirmed",version:3};
    let reads=0,release;
    const stalled=new Promise(resolve=>{release=resolve;});
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
      if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:500,json:{}});}
      if(path==="/schedule/catalog"){
        expect(url.searchParams.get("day")).toBe(day);
        expect(url.searchParams.get("tenant_id")).toBe(tenant);
        if(++reads===1){await stalled;return route.fulfill({json:[stale]});}
        return route.fulfill({json:[fresh]});
      }
      const data={
        "/auth/web/session":{session_id:"sample-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true},
        "/tenants":{items:[{id:tenant,name:"Sample studio",role:"receptionist",timezone:"UTC",status:"active"}]},
        "/services":{items:[]},
        "/schedule/professionals":[],
        "/schedule/slots":[],
        "/schedule/reception-bookings":[booking],
      }[path];
      return route.fulfill(data?{json:data}:{status:404,json:{}});
    });
    try{
      await page.goto("/operations?tab=reservations");
      await page.addStyleTag({content:"html{font-size:150%!important}"});
      await page.getByRole("button",{name:"Propose a new time",exact:true}).press("Enter");
      const dialog=page.getByRole("dialog",{name:"Propose a new time"});
      const send=dialog.getByRole("button",{name:"Send proposal to customer"});
      await expect(dialog.getByRole("status")).toHaveText("Loading replacement times.");
      await expect.poll(()=>reads).toBe(1);
      await page.clock.fastForward(10_001);
      await expect(dialog.getByRole("alert")).toContainText("Replacement times took too long");
      await expect(send).toBeDisabled();
      if(width===390)await dialog.screenshot({path:info.outputPath("proposal-availability-timeout.png"),animations:"disabled"});
      await dialog.getByRole("button",{name:"Retry availability"}).press("Enter");
      await expect(dialog.getByRole("heading",{name:"Propose a new time"})).toBeFocused();
      const freshOption=dialog.getByRole("button",{name:/Fresh Stylist/});
      await expect(freshOption).toBeVisible();
      release();
      await expect(dialog.getByRole("button",{name:/Stale Stylist/})).toHaveCount(0);
      await freshOption.press("Enter");
      await expect(send).toBeDisabled();
      await dialog.getByRole("button",{name:"Review selection"}).press("Enter");
      await expect(send).toBeEnabled();
      expect(reads).toBe(2);
      expect(writes).toEqual([]);
      expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    }finally{release();await page.unrouteAll({behavior:"wait"});}
  });
}
