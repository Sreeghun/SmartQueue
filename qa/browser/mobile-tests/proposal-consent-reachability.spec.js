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

for(const width of [320,390])test(`${width}px enlarged proposal review shows exact timezones and preserves explicit consent`,async({page})=>{
  await page.setViewportSize({width,height:720});
  const mixed={...proposal,replacement:{...replacement,timezone:"Asia/Kolkata"}};
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(), path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint)return route.fulfill({json:[mixed]});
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
  const summaries=[
    page.getByText(/^Current:.*10:00 am GMT(?:\+0)? \(UTC\)/i),
    page.getByText(/^Proposed:.*4:30 pm GMT\+5:30 \(Asia\/Kolkata\)/i),
    page.getByText(/^Respond by.*5:30 pm GMT\+5:30 \(Asia\/Kolkata\)/i)
  ];
  for(const line of summaries){
    await expect(line).toBeVisible();
    await line.evaluate(node=>{node.style.fontSize="26px";node.style.lineHeight="1.4";node.scrollIntoView({block:"center"});});
    expect(await line.evaluate(node=>{
      const r=document.createRange();r.selectNodeContents(node);
      return [...r.getClientRects()].every(rect=>rect.left>=0&&rect.right<=innerWidth+1);
    })).toBe(true);
  }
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

for(const width of [320,390]){
  test(`${width}px proposal acceptance requires a matching receipt and retries exactly the same consent`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    const writes=[];
    const valid={...booking,id:"confirmed-replacement",token_number:48,slot:replacement};
    const spoof={...valid,token_number:999,slot:{...replacement,tenant_id:"other-fixture",professional:"Wrong receipt clinician"}};
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
      if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
      if(path==="/api/v1/schedule/bookings")return route.fulfill({json:writes.length>1?[valid]:[booking]});
      if(path===endpoint)return route.fulfill({json:[{...proposal,status:writes.length>1?"accepted":"pending"}]});
      if(path===endpoint+"/"+proposal.id+"/accept"){
        expect(req.headers().authorization).toBe("Bearer "+session.access_token);
        writes.push({method:req.method(),body:req.postDataJSON(),key:req.headers()["idempotency-key"]});
        return route.fulfill({status:201,json:writes.length===1?spoof:valid});
      }
      if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("proposal-test@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"My Token",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    await page.getByRole("button",{name:"Review proposed time",exact:true}).click();
    const risk=page.getByRole("checkbox",{name:"I accept that this appointment may finish after my deadline",exact:true});
    const accept=page.getByRole("button",{name:"Accept new time",exact:true});
    await expect(accept).toBeDisabled();
    expect(writes).toEqual([]);
    await risk.tap();
    if(width===320){await accept.focus();await page.keyboard.press("Enter");}else await accept.tap();

    const retry=page.getByRole("button",{name:"Check acceptance",exact:true});
    const success=page.getByText(/Appointment changed. Your new reference is/).first();
    await expect(page.getByText(/The server did not confirm the change/)).toBeVisible();
    await expect(success).toHaveCount(0);
    await expect(page.getByText(/WF-0999|Wrong receipt clinician/)).toHaveCount(0);
    await expect(page.getByRole("heading",{name:service,exact:true}).locator("..").getByText("WF-0001",{exact:true})).toBeVisible();
    await retry.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toEqual({accept_risk:true});
    expect(writes[0].key).toBeTruthy();
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-proposal-acceptance-check.png"),animations:"disabled"});
    if(width===320){await expect(retry).toBeFocused();await page.keyboard.press("Enter");}else await retry.tap();
    await expect(success).toBeVisible();
    await expect(page.getByRole("heading",{name:service,exact:true}).locator("..").getByText("WF-0048",{exact:true})).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
  });
}

for(const width of [320,390])test("Timed-out proposal refresh requires a deliberate fresh review at "+width,async({page})=>{
  await page.setViewportSize({width,height:770});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const fresh={...proposal,replacement:{...replacement,id:"new-slot",professional:"Fresh sample professional"}};
  const late={...proposal,replacement:{...replacement,id:"late-slot",professional:"Outdated sample professional"}};
  let reads=0,release;
  const delayed=new Promise(resolve=>{release=resolve;});
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint){
      reads++;
      if(reads===1)return route.fulfill({json:[proposal]});
      if(reads===2){await delayed;await route.fulfill({json:[late]}).catch(()=>{});return;}
      return route.fulfill({json:[fresh]});
    }
    if(path.startsWith(endpoint+"/"))writes.push(req.method());
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("synthetic-user@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).click();
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).click();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"My Token"}).click();
    const review=page.getByRole("button",{name:"Review proposed time",exact:true});
    const refresh=page.getByRole("button",{name:"Refresh proposed changes",exact:true});
    const accept=page.getByRole("button",{name:"Accept new time",exact:true});
    const risk=page.getByRole("checkbox",{name:"I accept that this appointment may finish after my deadline",exact:true});
    await review.click();
    await risk.tap();
    await expect(accept).toBeEnabled();
    await page.addStyleTag({content:'[aria-label="Refresh proposed changes"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
    await assertReachable(refresh);
    await refresh.focus();
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads).toBe(2);
    await expect(accept).toBeDisabled();
    await page.clock.fastForward(11000);
    await expect(page.getByRole("alert").filter({hasText:"Checking proposed changes took too long."})).toBeVisible();
    await expect(refresh).toBeFocused();
    await expect(review).toBeDisabled();
    await expect(accept).toHaveCount(0);
    await page.clock.fastForward(21000);
    expect(reads).toBe(2);
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Proposed: .*Fresh sample professional/)).toBeVisible();
    release();
    await expect(review).toBeEnabled();
    await expect(page.getByText(/Proposed: .*Outdated sample professional/)).toHaveCount(0);
    await review.click();
    await expect(risk).not.toBeChecked();
    await expect(accept).toBeDisabled();
    expect(writes).toEqual([]);
  }finally{release();}
});

for(const width of [320,390])test(`${width}px manual My Token refresh keeps focus when proposals become verified empty`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const writes=[];
  let reads=0,release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path==="/api/v1/schedule/bookings")return route.fulfill({json:[booking]});
    if(path===endpoint&&req.method()==="GET"){
      if(++reads===1)return route.fulfill({json:[proposal]});
      await held;
      return route.fulfill({json:[]});
    }
    if(req.method()!=="GET")writes.push(path);
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("proposal@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await page.getByRole("button",{name:"Review proposed time",exact:true}).press("Enter");
  const risk=page.getByRole("checkbox",{name:"I accept that this appointment may finish after my deadline",exact:true});
  const accept=page.getByRole("button",{name:"Accept new time",exact:true});
  await expect(accept).toBeDisabled();
  await risk.press("Space");
  await expect(accept).toBeEnabled();
  const refresh=page.getByRole("button",{name:"Refresh proposed changes",exact:true});
  const empty=page.getByText("No proposed appointment changes to review.",{exact:true});
  try{
    await refresh.press("Enter");
    await expect.poll(()=>reads).toBe(2);
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-busy","true");
    await expect(empty).toHaveCount(0);
    await expect(accept).toBeDisabled();
    await page.keyboard.press("Enter");
    expect(reads).toBe(2);
  }finally{release();}
  await expect(empty).toBeVisible();
  await expect(empty).toHaveAttribute("aria-live","polite");
  await expect(empty).toHaveCSS("font-size","26px");
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeInViewport();
  await expect(accept).toHaveCount(0);
  await expect(risk).toHaveCount(0);
  await expect(page.getByRole("heading",{name:service,exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(writes).toEqual([]);
  expect(reads).toBe(2);
});
