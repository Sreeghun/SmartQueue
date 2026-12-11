import {expect,test} from "@playwright/test";

const day="2026-12-12",tenant="receipt-tenant";
const base={tenant_id:tenant,service_id:"receipt-service",business:"Synthetic Reschedule Studio",category:"salon",
  timezone:"Asia/Kolkata",professional:"Sample stylist",specialty:"Styling",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,service:"Sample service",branch_name:"Sample branch"};
const time=(hour,minute="00")=>day+"T"+hour+":"+minute+":00Z";
const oldSlot={...base,id:"old-slot",starts_at:time("10"),ends_at:time("10","30"),estimated_finish:time("10","30"),upper_finish:time("10","30")};
const next={...base,id:"new-slot",starts_at:time("11"),ends_at:time("11","30"),estimated_finish:time("11","30"),upper_finish:time("11","30")};
const dependent={id:"sample-dependent",name:"Sample dependent"};
const original={id:"old-booking",token_number:1,slot:oldSlot,status:"confirmed",source:"self",deadline:time("12"),risk:"on_track",version:1,dependent};
const moved={...original,id:"new-booking",token_number:2,slot:next};
const session={session_id:"receipt-session",user_id:"receipt-user",expires_at:"2026-12-11T10:00:00Z",can_use_operations:false,can_use_queue:false};
test.use({reducedMotion:"reduce"});
for(const [width,zoom,stalled] of [[320,200,true],[390,175,false]]){
  test(`${width}px an unverified reschedule keeps the reviewed request for a deliberate exact retry`,async({page})=>{
    await page.setViewportSize({width,height:780});
    await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
    let release,accepted=false;
    const hold=new Promise(resolve=>{release=resolve;});
    const attempts=[];
    await page.route("**/api/v1/**",async route=>{
      const request=route.request(),path=new URL(request.url()).pathname;
      if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
      if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[next]});
      if(path.endsWith("/schedule/bookings"))return route.fulfill({json:accepted?[moved]:[original]});
      if(path.endsWith("/old-booking/reschedule")){
        attempts.push({body:request.postDataJSON(),key:request.headers()["idempotency-key"]});
        if(attempts.length===1){
          if(stalled){
            await hold;
            try{await route.fulfill({status:201,json:moved});}catch{/* the timed-out browser request was aborted */}
            return;
          }
          return route.fulfill({status:201,json:{...moved,deadline:time("13"),slot:{...next,tenant_id:"other-tenant"}}});
        }
        accepted=true;
        return route.fulfill({status:201,json:moved});
      }
      return route.fulfill({json:{items:[]}});
    });
    try{
      await page.goto("/book#my-bookings");
      await page.addStyleTag({content:`html{font-size:${zoom}%}`});
      const opener=page.getByRole("button",{name:"Change appointment time",exact:true});
      await opener.focus();await page.keyboard.press("Enter");
      const dialog=page.getByRole("dialog",{name:"Change appointment time"});
      const slot=dialog.getByLabel("New appointment time");
      await slot.selectOption(next.id);
      const consent=dialog.getByRole("checkbox",{name:/Accept that the visit/});
      await consent.check();
      const confirm=dialog.getByRole("button",{name:"Confirm new time"});
      await confirm.focus();await page.keyboard.press("Enter");
      await expect.poll(()=>attempts.length).toBe(1);
      if(stalled){
        await page.keyboard.press("Enter");
        expect(attempts).toHaveLength(1);
        await page.clock.fastForward(12_100);
        release();
      }
      const check=dialog.getByRole("button",{name:"Check same change"});
      await expect(dialog.getByRole("alert")).toContainText("The change is not confirmed.");
      await expect(check).toBeFocused();
      await expect(slot).toBeDisabled();
      await expect(consent).toBeChecked();
      await expect(consent).toBeDisabled();
      await expect(page.getByText("Appointment changed.",{exact:false})).toHaveCount(0);
      expect(attempts).toHaveLength(1);
      expect(await check.evaluate(node=>{
        const box=node.getBoundingClientRect();
        return box.left>=0&&box.right<=innerWidth+1&&box.height>=44&&document.documentElement.scrollWidth<=innerWidth;
      })).toBe(true);
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Appointment changed. Your new reference is WF-0002.")).toBeVisible();
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toEqual(attempts[0]);
      expect(attempts[0].key).toBeTruthy();
      expect(attempts[0].body).toMatchObject({slot_id:next.id,expected_version:1,deadline:original.deadline.replace("Z",".000Z"),accept_risk:true});
    }finally{release();await page.unrouteAll({behavior:"wait"});}
  });
}
