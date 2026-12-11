import {expect,test} from "@playwright/test";

const groupId="sample-group";
const date="2026-12-12";
const members=[0,1].map(index=>({
  id:"member-"+index,version:3,status:"confirmed",source:"self",risk:"none",deadline:null,
  ahead:null,token_number:32+index,slot:{
    id:"fixture-slot-"+index,tenant_id:"fixture-clinic",service_id:"sample-service",allocation:"appointment",
    starts_at:date+"T0"+(8+index)+":00:00Z",ends_at:date+"T0"+(8+index)+":30:00Z",
    estimated_finish:date+"T0"+(8+index)+":30:00Z",upper_finish:date+"T0"+(8+index)+":30:00Z",
    service:"Synthetic visit",business:"Synthetic Family Clinic",professional:"Sample practitioner",timezone:"Asia/Kolkata",
  },
}));
const other={...members[0],id:"other-visit",token_number:85,slot:{...members[0].slot,id:"other-slot",service:"Independent visit"}};
const confirmed={id:groupId,items:members,estimated_finish:members[1].slot.estimated_finish,
  upper_finish:members[1].slot.upper_finish,deadline:null,risk:"none"};
const receipt={id:groupId,items:members.map(member=>({id:member.id,version:4,status:"cancelled"}))};
test.use({reducedMotion:"reduce",hasTouch:true});

for(const width of [320,390]){
  test(`${width}px mobile group cancellation only confirms an exact receipt and never auto-replays`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.setFixedTime(new Date("2026-12-11T08:00:00Z"));
    const writes=[];
    const session={access_token:"synthetic-family-session",user_id:"fixture-customer",expires_at:"2026-12-13T10:00:00Z"};
    let release;
    const refresh=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
      if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
      if(path.endsWith("/booking-groups/"+groupId+"/cancel")){
        expect(req.headers().authorization).toBe("Bearer "+session.access_token);
        writes.push({method:req.method(),body:req.postDataJSON()});
        return route.fulfill({json:writes.length===1?{...receipt,items:[receipt.items[0]]}:receipt});
      }
      if(path.endsWith("/schedule/booking-groups")){
        if(writes.length===2)await refresh;
        return route.fulfill({json:[writes.length===2?{...confirmed,items:members.map(x=>({...x,version:4,status:"cancelled"}))}:confirmed]});
      }
      if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[...members,other]});
      if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("group-review@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"My Token",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const showReceipt=page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/});
    await expect(showReceipt).toHaveAttribute("aria-expanded","false");
    await expect(page.getByText("2 appointments in this receipt",{exact:true})).toBeVisible();
    await showReceipt.focus();
    await page.keyboard.press("Enter");
    const hideReceipt=page.getByRole("button",{name:/Hide receipt for Synthetic Family Clinic/});
    await expect(hideReceipt).toHaveAttribute("aria-expanded","true");
    await expect(hideReceipt).toBeFocused();
    await hideReceipt.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-mobile-group-receipt-disclosure.png"),animations:"disabled"});
    await page.getByRole("button",{name:"Cancel entire group",exact:true}).click();
    expect(writes).toEqual([]);
    const reschedule=page.getByRole("button",{name:"Reschedule entire group",exact:true});
    const individualChanges=page.getByRole("button",{name:"Change appointment time",exact:true});
    await expect(reschedule).toBeVisible();
    await expect(individualChanges).toHaveCount(3);
    await page.getByRole("button",{name:"Confirm group cancellation",exact:true}).click();
    const failure=page.getByText(/We couldn’t verify that every appointment was cancelled/);
    const success=page.getByText("All appointments in this group were cancelled.",{exact:true});
    await expect(failure).toBeVisible();
    await expect(reschedule).toHaveCount(0);
    await expect(individualChanges).toHaveCount(1);
    await expect(page.getByRole("button",{name:"Cancel booking",exact:true})).toHaveCount(1);
    await expect(page.getByText("Changes paused until the group cancellation is verified.",{exact:true})).toHaveCount(2);
    await page.getByRole("button",{name:"Check group receipt",exact:true}).click();
    await expect(reschedule).toHaveCount(0);
    await expect(individualChanges).toHaveCount(1);
    await expect(success).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Keep appointments",exact:true})).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Close cancellation review",exact:true})).toBeVisible();
    expect(writes).toHaveLength(1);
    const retry=page.getByRole("button",{name:"Retry same cancellation",exact:true});
    await retry.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-mobile-group-changes-paused.png"),animations:"disabled"});
    await page.getByRole("button",{name:"Close cancellation review",exact:true}).click();
    await page.getByRole("button",{name:/Hide receipt for Synthetic Family Clinic/}).click();
    await expect(individualChanges).toHaveCount(1);
    await page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/}).click();
    await expect(reschedule).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    await page.getByRole("button",{name:"Review unconfirmed cancellation",exact:true}).click();
    await expect(failure).toBeVisible();
    await expect(page.getByRole("button",{name:"Keep appointments",exact:true})).toHaveCount(0);
    expect(writes).toHaveLength(1);
    try{
      if(width===320){
        await retry.focus();
        await page.keyboard.press("Enter");
      }else await retry.tap();
      await expect(success).toBeVisible();
      expect(writes).toEqual(Array(2).fill({method:"POST",body:{members:members.map(x=>({booking_id:x.id,expected_version:x.version}))}}));
    }finally{release();}
  });
}
