import {expect,test} from "@playwright/test";

for(const width of [320,390]){
  test("calendar review stays invalidated after a verified slot disappears at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:"reduce"});
    const day="2030-01-07",tenant="synthetic-calendar";
    await page.clock.install({time:new Date(day+"T08:00:00Z")});
    const common={tenant_id:tenant,professional:"Sample professional",professional_id:"sample-professional",
      service:"Consultation",service_id:"sample-service",branch_name:"Sample branch",duration_min:30,buffer_min:0,
      allocation:"appointment",published:true,timezone:"UTC"};
    const old={...common,id:"original",starts_at:day+"T10:00:00Z",available:false};
    const next={...common,id:"replacement",starts_at:day+"T11:00:00Z",available:true};
    const booking={id:"sample-booking",token_number:94,slot:old,source:"self",status:"confirmed",version:3};
    let slots=[old,next],reads=0,slotsReads=0;
    const writes=[];
    let releaseCheck;
    const pendingCheck=new Promise(resolve=>{releaseCheck=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:500,json:{message:"Unexpected write."}});}
      if(path==="/schedule/catalog"){
        const n=++reads;
        if(n===2)await pendingCheck;
        if(n===3)return route.fulfill({status:503,json:{message:"Availability temporarily unavailable."}});
        return route.fulfill({json:[next]});
      }
      if(path==="/schedule/slots")slotsReads++;
      const data={
        "/auth/web/session":{session_id:"sample-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true},
        "/tenants":{items:[{id:tenant,name:"Sample studio",role:"receptionist",timezone:"UTC",status:"active"}]},
        "/services":{items:[]},
        "/schedule/professionals":[],
        "/schedule/slots":slots,
        "/schedule/reception-bookings":[booking],
      }[path];
      return route.fulfill(data?{json:data}:{status:404,json:{}});
    });
    try{
      await page.goto("/operations?tab=calendar");
      await page.addStyleTag({content:"html{font-size:150%!important}"});
      const calendar=page.getByRole("region",{name:"Appointment calendar"});
      const source=calendar.getByRole("button",{name:/Select WF-0094/});
      await expect(source).toBeVisible();
      await source.press("Enter");
      const replacement=calendar.getByRole("button",{name:"Review replacement"});
      await replacement.press("Enter");
      const dialog=page.getByRole("dialog",{name:"Propose a new time"});
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button",{name:"Review selection"}).press("Enter");
      const send=dialog.locator("button[type=submit]");
      await expect(send).toBeEnabled();
      await send.press("Enter");
      await expect.poll(()=>reads).toBe(2);

      slots=[old];
      await page.clock.fastForward(21_000);
      const alert=dialog.getByRole("alert").filter({hasText:"This calendar review is no longer current"});
      await expect(alert).toBeVisible();
      await expect(send).toBeDisabled();
      await expect(alert).toBeFocused();
      expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
      releaseCheck();
      await expect(send).toHaveText("Send proposal to customer");
      if(width===390)await dialog.screenshot({path:info.outputPath("calendar-review-expired.png"),animations:"disabled"});
      expect(writes).toEqual([]);

      slots=[old,next];
      const priorSlotsReads=slotsReads;
      await page.clock.fastForward(21_000);
      await expect.poll(()=>slotsReads).toBeGreaterThan(priorSlotsReads);
      await expect(alert).toBeVisible();
      await expect(send).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(calendar.getByRole("heading",{name:"Appointment calendar"})).toBeFocused();
      await expect(replacement).toBeVisible();
      await replacement.press("Enter");
      const bookingContext=dialog.getByText(/WF-0094 · Consultation · 7 Jan 2030, 10:00 am/);
      await expect(bookingContext).toBeVisible();
      const retry=dialog.getByRole("button",{name:"Retry availability"});
      await expect(retry).toBeVisible();
      await expect(send).toBeDisabled();
      expect(reads).toBe(3);
      await retry.press("Enter");
      const review=dialog.getByRole("button",{name:"Review selection"});
      await expect(review).toBeVisible();
      await expect(dialog.getByRole("heading",{name:"Propose a new time"})).toBeFocused();
      await expect(bookingContext).toBeVisible();
      await expect(send).toBeDisabled();
      expect(reads).toBe(4);
      await review.press("Enter");
      await expect(send).toBeEnabled();
      expect(writes).toEqual([]);
    }finally{releaseCheck();}
  });
}
