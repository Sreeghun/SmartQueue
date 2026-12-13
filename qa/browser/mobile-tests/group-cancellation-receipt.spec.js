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
    const timedOut=width===320;
    const clock=new Date("2026-12-11T08:00:00Z");
    if(timedOut)await page.clock.install({time:clock});
    else await page.clock.setFixedTime(clock);
    const writes=[];
    const session={access_token:"synthetic-family-session",user_id:"fixture-customer",expires_at:"2026-12-13T10:00:00Z"};
    let release,releaseLate;
    const refresh=new Promise(resolve=>{release=resolve;});
    const late=new Promise(resolve=>{releaseLate=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
      if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
      if(path.endsWith("/booking-groups/"+groupId+"/cancel")){
        expect(req.headers().authorization).toBe("Bearer "+session.access_token);
        writes.push({method:req.method(),body:req.postDataJSON()});
        if(timedOut&&writes.length===1){await late;return route.fulfill({json:receipt});}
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
    if(timedOut){
      await expect.poll(()=>writes.length).toBe(1);
      await expect(page.getByRole("button",{name:"Cancelling…",exact:true})).toBeDisabled();
      await expect(individualChanges).toHaveCount(1);
      await page.clock.fastForward(13_000);
      await expect(failure).toBeVisible();
      await expect(success).toHaveCount(0);
      releaseLate();
    }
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

for(const width of [320,390])test(`${width}px closing a group receipt discards its unsent cancellation review`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-11T08:00:00Z"));
  const writes=[];
  const token="synthetic-family-reopen";
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:{access_token:token,user_id:"fixture-user",expires_at:"2026-12-13T10:00:00Z"}});
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:501});}
    if(path.endsWith("/schedule/booking-groups")){
      expect(req.headers().authorization).toBe("Bearer "+token);
      return route.fulfill({json:[confirmed]});
    }
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[...members,other]});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("group@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const show=page.getByRole("button",{name:/View receipt for Synthetic Family Clinic/});
  const hide=page.getByRole("button",{name:/Hide receipt for Synthetic Family Clinic/});
  const cancel=page.getByRole("button",{name:"Cancel entire group",exact:true});
  const keep=page.getByRole("button",{name:"Keep appointments",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm group cancellation",exact:true});
  await show.press("Enter");
  await cancel.press("Enter");
  await expect(keep).toBeFocused();
  await expect(keep.getByText("Keep appointments",{exact:true})).toHaveCSS("font-size","26px");
  await expect(keep).toBeInViewport();
  await expect(confirm).toBeVisible();
  const [keepBox,confirmBox]=await Promise.all([keep.boundingBox(),confirm.boundingBox()]);
  expect(keepBox.y+keepBox.height).toBeLessThanOrEqual(confirmBox.y);
  for(const box of [keepBox,confirmBox]){
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  }
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeInViewport();
  await page.keyboard.press("Shift+Tab");
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  await expect(confirm).toHaveCount(0);
  expect(writes).toEqual([]);
  await cancel.press("Enter");
  await expect(keep).toBeFocused();
  await hide.press("Enter");
  await expect(show).toBeFocused();
  await expect(confirm).toHaveCount(0);
  await show.press("Enter");
  await expect(hide).toBeFocused();
  await expect(confirm).toHaveCount(0);
  await expect(cancel).toBeVisible();
  await expect(page.getByText("2 confirmed",{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual([]);
});
