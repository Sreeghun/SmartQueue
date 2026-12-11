import {expect,test} from "@playwright/test";

const date="2026-12-11";
const start=date+"T10:00:00Z", finish=date+"T10:30:00Z";
const service="Extended consultation and individual treatment planning";
const current={id:"current-slot",tenant_id:"synthetic-studio",business:"Synthetic Community Studio",
  service,professional:"Sample professional",branch_name:"Synthetic North and Central Branch",timezone:"UTC",
  allocation:"appointment",starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true};
const replacement={...current,id:"replacement-slot",starts_at:date+"T11:00:00Z",ends_at:date+"T11:30:00Z",
  estimated_start:date+"T11:00:00Z",estimated_finish:date+"T11:30:00Z",upper_finish:date+"T11:30:00Z"};
const booking={id:"proposal-visit",token_number:1,status:"confirmed",version:1,source:"self",risk:"none",
  deadline:date+"T11:10:00Z",ahead:null,slot:current};
const proposal={id:"proposal-fixture",booking_id:booking.id,current,replacement,expires_at:"2026-12-10T12:00:00Z",status:"pending"};
const session={access_token:"synthetic-proposal-token",user_id:"fixture-account",expires_at:"2026-12-11T10:00:00Z"};
const endpoint="/api/v1/schedule/reschedule-proposals";

async function assertReachable(control){
  await control.evaluate(node=>node.scrollIntoView({block:"center"}));
  const box=await control.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(await control.evaluate(node=>{
    const r=node.getBoundingClientRect();
    const target=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return r.left>=0&&r.right<=innerWidth+1&&!!target&&node.contains(target)&&node.scrollWidth<=node.clientWidth;
  })).toBe(true);
}

test.use({hasTouch:true});

test("320px enlarged proposal review preserves keyboard focus and explicit deadline consent",async({page})=>{
  await page.setViewportSize({width:320,height:720});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint)return route.fulfill({json:[proposal]});
    if(path.startsWith(endpoint+"/")){
      writes.push({path,body:req.postDataJSON()});
      return route.fulfill({status:409,json:{code:"TEST_ONLY"}});
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  const review=page.getByRole("button",{name:"Review proposed time",exact:true});
  const back=page.getByRole("button",{name:"Back without changing appointment",exact:true});
  const risk=page.getByRole("checkbox",{name:"I accept that this appointment may finish after my deadline",exact:true});
  const accept=page.getByRole("button",{name:"Accept new time",exact:true});
  const decline=page.getByRole("button",{name:"Decline and keep current appointment",exact:true});
  await expect(review).toBeVisible();
  await page.addStyleTag({content:`[aria-label="Review proposed time"] > [dir],
    [aria-label="Back without changing appointment"] > [dir],
    [aria-label="Accept new time"] > [dir],
    [aria-label="Decline and keep current appointment"] > [dir],
    [role="checkbox"] > [dir]{font-size:26px !important;line-height:1.4 !important}`});
  await expect(review.locator("[dir]").first()).toHaveCSS("font-size","26px");
  await assertReachable(review);
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(back).toBeFocused();
  await expect(risk).toBeVisible();
  await expect(accept).toBeDisabled();
  await assertReachable(risk);
  await assertReachable(decline);
  await risk.focus();
  await page.keyboard.press("Space");
  await expect(risk).toBeChecked();
  await expect(accept).toBeEnabled();
  await assertReachable(accept);
  expect(writes).toEqual([]);
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(review).toBeFocused();
  await expect(accept).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(risk).not.toBeChecked();
  await expect(accept).toBeDisabled();
  await risk.tap();
  await expect(risk).toBeChecked();
  await expect(accept).toBeEnabled();
  await risk.tap();
  await expect(risk).not.toBeChecked();
  await expect(accept).toBeDisabled();
  expect(writes).toEqual([]);
});

for(const width of [320,390])test("Stale proposal review requires verification and fresh consent at "+width,async({page})=>{
  await page.setViewportSize({width,height:770});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const changed={...proposal,replacement:{...replacement,id:"fresh-replacement-slot",professional:"Replacement professional"}};
  const moved={...changed,replacement:{...changed.replacement,id:"second-replacement-slot",professional:"Second replacement professional"}};
  const writes=[];
  let declined=false,reads=0,release;
  const secondRead=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint){
      reads++;
      if(reads===1)return route.fulfill({json:[proposal]});
      if(reads===2){await secondRead;return route.fulfill({json:[{...proposal,replacement:{...replacement,timezone:"Invalid/Timezone"}}]});}
      return route.fulfill({json:[{...(reads===3?changed:moved),status:declined?"declined":"pending"}]});
    }
    if(path.startsWith(endpoint+"/")){
      writes.push({path,body:req.postDataJSON()});
      expect(path).toBe(endpoint+"/"+proposal.id+"/decline");
      declined=true;
      return route.fulfill({json:{...moved,status:"declined"}});
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  await page.addStyleTag({content:`[aria-label="Refresh proposed changes"] > [dir],
    [aria-label="Review proposed time"] > [dir], [aria-label="Accept new time"] > [dir],
    [aria-label="Decline and keep current appointment"] > [dir], [role="checkbox"] > [dir] {
      font-size:26px !important;line-height:1.4 !important
    }`});
  const review=page.getByRole("button",{name:"Review proposed time",exact:true});
  const refresh=page.getByRole("button",{name:"Refresh proposed changes",exact:true});
  const back=page.getByRole("button",{name:"Back without changing appointment",exact:true});
  const risk=page.getByRole("checkbox",{name:"I accept that this appointment may finish after my deadline",exact:true});
  const accept=page.getByRole("button",{name:"Accept new time",exact:true});
  const decline=page.getByRole("button",{name:"Decline and keep current appointment",exact:true});
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(back).toBeFocused();
  await risk.focus();
  await page.keyboard.press("Space");
  await expect(accept).toBeEnabled();
  await assertReachable(refresh);
  await refresh.focus();
  try{
    await page.keyboard.press("Enter");
    await expect(accept).toBeDisabled();
    await expect(decline).toBeDisabled();
    expect(writes).toEqual([]);
  }finally{release();}
  await expect(page.getByText("Could not verify proposed changes. Refresh before making a decision.",{exact:true})).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(review).toBeDisabled();
  await expect(accept).toHaveCount(0);
  await expect(decline).toBeDisabled();
  expect(writes).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(page.getByText(/Proposed: .*Replacement professional/)).toBeVisible();
  await expect(review).toBeEnabled();
  await review.click();
  await expect(risk).not.toBeChecked();
  await expect(accept).toBeDisabled();
  await risk.focus();
  await page.keyboard.press("Space");
  await expect(accept).toBeEnabled();
  await refresh.click();
  await expect(page.getByText(/Proposed: .*Second replacement professional/)).toBeVisible();
  await expect(accept).toHaveCount(0);
  await expect(review).toBeEnabled();
  await review.click();
  await expect(risk).not.toBeChecked();
  await expect(accept).toBeDisabled();
  expect(writes).toEqual([]);
  await assertReachable(decline);
  await decline.click();
  await expect(page.getByText("Proposal declined. Your current appointment stays booked.",{exact:true})).toBeVisible();
  await expect(page.getByText(/Original appointment .*10:00 am/i)).toBeVisible();
  expect(writes).toEqual([{path:endpoint+"/"+proposal.id+"/decline",body:{}}]);
});

for(const width of [320,390])test("An unverified decline requires a read-only check at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:770});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  let writes=0, observed=false;
  await page.route("**/api/v1/**",route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint)return route.fulfill({json:[{...proposal,status:observed?"declined":"pending"}]});
    if(path.endsWith("/decline")){
      writes++;
      return route.fulfill({json:{...proposal,id:"wrong-proposal-receipt",status:"declined"}});
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  const decline=page.getByRole("button",{name:"Decline and keep current appointment",exact:true});
  await decline.click();
  const check=page.getByRole("button",{name:"Check proposal status",exact:true});
  await expect(check).toBeVisible();
  await expect(decline).toBeDisabled();
  await expect(page.getByText("Decision unconfirmed",{exact:true})).toBeVisible();
  await expect(page.getByText("Awaiting your decision",{exact:true})).toHaveCount(0);
  await expect(page.getByText(/^Proposal declined\./)).toHaveCount(0);
  await expect(page.getByText(/Original appointment .*10:00 am/i)).toBeVisible();
  await page.addStyleTag({content:'[aria-label="Check proposal status"] > [dir]{font-size:26px!important;line-height:1.4!important}'});
  await assertReachable(check);
  expect(writes).toBe(1);
  if(width===390)await check.locator("..").screenshot({path:info.outputPath("unverified-proposal-decline-synthetic.png"),animations:"disabled"});
  observed=true;
  await check.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Proposal declined. This decision did not move your appointment.")).toBeVisible();
  await expect(check).toHaveCount(0);
  await expect(page.getByText("Decision unconfirmed",{exact:true})).toHaveCount(0);
  expect(writes).toBe(1);
});
