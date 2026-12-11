import {expect,test} from "@playwright/test";

const session={session_id:"dependent-read-test",user_id:"synthetic-account",expires_at:"2099-01-02T00:00:00Z",
  can_use_operations:false,can_use_queue:false};
const profile={id:"745a428e-5785-44c9-a956-495a36c04500",name:"Synthetic dependent"};

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("Account hides unverified dependents and recovers by keyboard at 320px",async({page})=>{
  let release,releaseRetry;
  const held=new Promise(resolve=>{release=resolve;});
  const heldRetry=new Promise(resolve=>{releaseRetry=resolve;});
  const fixtures=[{json:{items:[profile]}},held,heldRetry,
    {json:{items:[profile,{id:"bad-id",name:"Partial result"}]}},{json:[]},{json:{items:[]}},
    {status:401,json:{message:"Expired"}}];
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){
      writes.push([req.method(),path]);
      return route.fulfill({status:405,json:{}});
    }
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents")){
      reads.push(req.headers()["x-winterfell-session"]);
      return route.fulfill(await fixtures.shift());
    }
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/account#dependents");
  const panel=page.locator("#dependents");
  const summary=panel.locator("summary");
  const retry=panel.getByRole("button",{name:"Retry dependent profiles"});
  const empty=panel.getByText("No active dependent profiles.");
  await summary.focus();
  await page.keyboard.press("Enter");
  await panel.getByRole("button",{name:"Archive "+profile.name}).click();
  await expect(panel.getByRole("button",{name:"Confirm archive"})).toBeVisible();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(panel).not.toHaveAttribute("open","");
  await page.keyboard.press("Enter");
  async function expectPrivateStateCleared(){
    await expect(panel.getByText(profile.name,{exact:true})).toHaveCount(0);
    await expect(panel.getByRole("button",{name:/archive|add dependent/i})).toHaveCount(0);
    await expect(empty).toHaveCount(0);
  }
  try{
    await expect(panel.getByRole("status")).toHaveText("Loading dependent profiles.");
    await expectPrivateStateCleared();
  }finally{release({status:503,json:{message:"Unavailable"}});}
  for(let attempt=0;attempt<4;attempt++){
    await expect(panel.getByRole("alert")).toHaveText("Could not load dependent profiles.");
    await expectPrivateStateCleared();
    await expect(retry).toHaveCount(1);
    if(attempt===0)await retry.focus();
    await expect(retry).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.keyboard.press("Enter");
    if(attempt===0){
      try{
        await expect(panel.getByRole("status")).toHaveText("Loading dependent profiles.");
        await expect(panel.getByRole("button")).toBeFocused();
        await page.keyboard.press("Enter");
        await expectPrivateStateCleared();
        expect(reads).toHaveLength(3);
      }finally{releaseRetry({json:{items:[profile,profile]}});}
    }
  }
  await expect(empty).toBeVisible();
  await expect(summary).toBeFocused();
  await expect(panel.getByRole("button",{name:"Add dependent"})).toBeDisabled();
  await summary.press("Enter");
  await expect(panel).not.toHaveAttribute("open","");
  await summary.press("Enter");
  await expect(page.getByRole("textbox",{name:"Email"})).toBeVisible();
  await expect(panel).toHaveCount(0);
  expect(reads).toEqual(Array(7).fill(session.session_id));
  expect(writes).toEqual([]);
});

for(const width of [320,390])test("stalled dependent read waits for a deliberate retry at "+width,async({page},info)=>{
  await page.clock.install();
  await page.setViewportSize({width,height:820});
  const reads=[], writes=[];
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents")){
      reads.push(req.headers()["x-winterfell-session"]);
      if(reads.length===1){await held;return route.fulfill({json:{items:[profile]}}).catch(()=>{});}
      return route.fulfill({json:{items:[]}});
    }
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/account#dependents");
    await page.addStyleTag({content:"html{font-size:150%}"});
    const panel=page.locator("#dependents");
    const summary=panel.locator("summary");
    await summary.press("Enter");
    await expect.poll(()=>reads.length).toBe(1);
    await expect(panel.getByRole("status")).toHaveText("Loading dependent profiles.");
    await page.clock.fastForward(10_001);
    await expect(panel.getByRole("alert")).toHaveText("The dependent profile check took too long. Retry to check again.");
    await summary.press("Tab");
    const retry=panel.getByRole("button",{name:"Retry dependent profiles"});
    await expect(retry).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await panel.getByRole("alert").screenshot({path:info.outputPath("dependent-read-timeout.png")});
    await page.clock.fastForward(15_000);
    expect(reads).toHaveLength(1);
    await expect(panel.getByRole("button",{name:"Add dependent"})).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(panel.getByText("No active dependent profiles.")).toBeVisible();
    await expect(summary).toBeFocused();
    release();
    await expect(panel.getByText(profile.name,{exact:true})).toHaveCount(0);
    expect(reads).toEqual(Array(2).fill(session.session_id));
    expect(writes).toEqual([]);
  }finally{release();}
});

for(const width of [320,390])test("dependent archive review puts keyboard focus on Keep and returns it to the same profile at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:880});
  const neighbor={...profile,id:"12264653-45ab-4495-8ce3-71f33bac126f",name:"Second synthetic dependent"};
  const writes=[];
  const reads=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents")){
      reads.push(req.headers()["x-winterfell-session"]);
      return route.fulfill({json:{items:[profile,neighbor]}});
    }
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/account#dependents");
  const panel=page.locator("#dependents");
  await panel.locator("summary").press("Enter");
  await page.addStyleTag({content:"html{font-size:150%}"});
  const first=panel.getByRole("button",{name:"Archive "+profile.name});
  const second=panel.getByRole("button",{name:"Archive "+neighbor.name});
  const keep=panel.getByRole("button",{name:"Keep profile"});
  await second.press("Enter");
  await expect(keep).toBeFocused();
  await expect(keep).toBeInViewport();
  await expect(first).toBeVisible();
  const confirmation=panel.getByRole("button",{name:"Confirm archive"});
  await page.keyboard.press("Tab");
  await expect(confirmation).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(keep).toBeFocused();
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
  const row=panel.locator("article").filter({hasText:neighbor.name});
  const boxes=await Promise.all([row.boundingBox(),keep.boundingBox(),confirmation.boundingBox()]);
  for(const button of boxes.slice(1)){
    expect(button.x).toBeGreaterThanOrEqual(boxes[0].x);
    expect(button.x+button.width).toBeLessThanOrEqual(boxes[0].x+boxes[0].width);
  }
  if(width===390)await row.screenshot({path:info.outputPath("dependent-archive-review.png"),animations:"disabled"});
  await page.keyboard.press("Enter");
  await expect(keep).toHaveCount(0);
  await expect(second).toBeFocused();
  await expect(first).toBeVisible();
  expect(reads).toEqual([session.session_id]);
  expect(writes).toEqual([]);
});

for(const width of [320,390])test("an unverified dependent creation requires checking the list before a new write at "+width,async({page},info)=>{
  await page.setViewportSize({width,height:820});
  await page.clock.install();
  const added={id:"12264653-45ab-4495-8ce3-71f33bac126f",name:"New synthetic family member"};
  const reads=[], writes=[];
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents")){
      if(req.method()==="POST"){
        writes.push(req.postDataJSON());
        if(width===320)await held;
        return route.fulfill({status:201,json:width===320?added:{...added,name:"Different synthetic family member"}}).catch(()=>{});
      }
      reads.push(req.headers()["x-winterfell-session"]);
      return route.fulfill({json:{items:reads.length===1?[profile]:[profile,added]}});
    }
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try {
    await page.goto("/account#dependents");
    await page.addStyleTag({content:"html{font-size:150%}"});
    const panel=page.locator("#dependents");
    const summary=panel.locator("summary");
    await summary.press("Enter");
    const name=panel.getByRole("textbox",{name:"Dependent name"});
    const consent=panel.getByRole("checkbox");
    await name.fill(added.name);
    await consent.press("Space");
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button",{name:"Add dependent"})).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(()=>writes.length).toBe(1);
    if(width===320)await page.clock.fastForward(10_001);
    await expect(panel.getByRole("alert")).toHaveText(/change was not confirmed/i);
    const retry=panel.getByRole("button",{name:"Retry dependent profiles"});
    await expect(retry).toBeFocused();
    await expect(name).toHaveCount(0);
    await expect(panel.getByText(profile.name,{exact:true})).toHaveCount(0);
    expect(reads).toHaveLength(1);
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
    if(width===390)await panel.screenshot({path:info.outputPath("dependent-change-recovery.png"),animations:"disabled"});
    release();
    await expect(panel.getByText(added.name,{exact:true})).toHaveCount(0);
    await retry.press("Enter");
    await expect(panel.getByText(added.name,{exact:true})).toBeVisible();
    await expect(panel.getByText(profile.name,{exact:true})).toBeVisible();
    await expect(panel.getByRole("status")).toHaveText(/Current profiles checked/);
    await expect(summary).toBeFocused();
    await expect(name).toBeEmpty();
    await expect(consent).not.toBeChecked();
    await expect(panel.getByRole("button",{name:"Add dependent"})).toBeDisabled();
    expect(reads).toEqual(Array(2).fill(session.session_id));
    expect(writes).toEqual([{name:added.name,confirm_authority:true}]);
  }finally{release();}
});

test("an unexpected archive reply is not presented as success",async({page})=>{
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/account/dependents/"+profile.id)){
      writes.push(req.method());
      return writes.length===1?route.fulfill({json:{unexpected:true}}):route.fulfill({status:204});
    }
    if(path.endsWith("/account/dependents")){
      reads.push(req.method());
      return route.fulfill({json:{items:[profile]}});
    }
    if(path.endsWith("/tenants")||path.endsWith("/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/account#dependents");
  const panel=page.locator("#dependents");
  await panel.locator("summary").press("Enter");
  const archive=panel.getByRole("button",{name:"Archive "+profile.name});
  const confirm=panel.getByRole("button",{name:"Confirm archive"});
  await archive.press("Enter");
  await confirm.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(/change was not confirmed/i);
  await expect(panel.getByText(/Profile archived/)).toHaveCount(0);
  expect(reads).toEqual(["GET"]);
  await panel.getByRole("button",{name:"Retry dependent profiles"}).press("Enter");
  await expect(archive).toBeVisible();
  await archive.press("Enter");
  await confirm.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Profile archived. Existing appointments were not changed.");
  expect(reads).toEqual(["GET","GET"]);
  expect(writes).toEqual(["DELETE","DELETE"]);
});
