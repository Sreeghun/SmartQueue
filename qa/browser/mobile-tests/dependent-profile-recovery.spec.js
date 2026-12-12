import {expect,test} from "@playwright/test";

const dependent={id:"sample-one",name:"Synthetic dependent"};
const account={access_token:"mobile-fixture-one",user_id:"mobile-user-one",expires_at:"2026-12-11T10:00:00Z"};
const second={...account,access_token:"mobile-fixture-two",user_id:"mobile-user-two"};
const endpoint="/api/v1/account/dependents";

async function setup(page,respond,mutate){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[],reads=[];let login=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:++login===1?account:second});
    if(path==="/api/v1/auth/logout")return route.fulfill({status:204});
    if(path===endpoint&&req.method()==="GET"){
      reads.push(req.headers().authorization);
      return route.fulfill(await respond(reads.length,reads.at(-1)));
    }
    if(path.startsWith(endpoint)){
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await mutate(req));
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  return {writes,reads};
}
async function signIn(page){
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
}

test.use({reducedMotion:"reduce",hasTouch:true});

test("320px dependent profiles distinguish malformed from empty and retry with stable focus",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[null,dependent]}}:pending);
  await signIn(page);
  const retry=page.getByRole("button",{name:"Retry profiles",exact:true});
  await expect(page.getByText("Dependent profiles are unavailable.",{exact:true})).toBeVisible();
  await expect(page.getByText("No active dependent profiles.",{exact:true})).toHaveCount(0);
  await expect(page.getByText(dependent.name,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Add dependent",exact:true})).toHaveCount(0);
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Dependent profiles",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-dependent-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release({json:{items:[]}});}
  await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(retry).toHaveCount(0);
  expect(fixture.writes).toEqual([]);
});

test("390px uncertain create only issues one write and a late account response cannot render after switch",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,(n,authorization)=>authorization.endsWith(second.access_token)?{json:{items:[]}}:
    n===1?{json:{items:[dependent]}}:pending,()=>({status:503,json:{message:"Write not confirmed"}}));
  await signIn(page);
  await page.getByRole("textbox",{name:"Dependent name"}).fill("Uncertain draft");
  await page.getByRole("checkbox",{name:/I confirm I have permission/}).click();
  await page.getByRole("button",{name:"Add dependent",exact:true}).click();
  try{
    await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
    await expect(page.getByRole("button",{name:"Archive "+dependent.name,exact:true})).toHaveCount(0);
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await page.getByRole("button",{name:"Sign out",exact:true}).click();
    await signIn(page);
    await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
  }finally{release({json:{items:[dependent]}});}
  await expect(page.getByText(dependent.name,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Dependent name"})).toHaveValue("");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(fixture.writes).toEqual([{method:"POST",body:{name:"Uncertain draft",confirm_authority:true}}]);
});

for(const width of [320,390]){
  test(`${width}px Archive names the dependent, defaults to Keep, and clears when leaving Profile`,async({page},info)=>{
    await page.setViewportSize({width,height:844});
    const fixture=await setup(page,()=>({json:{items:[{id:"sample-other",name:"Another sample profile"},dependent]}}));
    await signIn(page);
    const archive=page.getByRole("button",{name:"Archive "+dependent.name,exact:true});
    const keep=page.getByRole("button",{name:"Keep profile",exact:true});
    const confirm=page.getByRole("button",{name:"Confirm archive",exact:true});
    const message=page.getByText("Archive "+dependent.name+"? Existing appointments stay booked.",{exact:true});
    await archive.focus();
    await page.keyboard.press("Enter");
    await expect(message).toBeVisible();
    await expect(page.getByText("Archive Another sample profile? Existing appointments stay booked.",{exact:true})).toHaveCount(0);
    await page.addStyleTag({content:'[role="button"] > [dir] {font-size: 26px !important; line-height: 1.4 !important}'});
    await expect(keep.locator("[dir]").first()).toHaveCSS("font-size","26px");
    await expect(keep).toBeFocused();
    for(const action of [keep,confirm]){
      const box=await action.boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
    }
    if(width===390){
      await message.evaluate(node=>node.scrollIntoView({block:"center"}));
      await page.screenshot({path:info.outputPath("winterfell-dependent-archive-review.png"),animations:"disabled"});
    }
    await page.keyboard.press("Enter");
    await expect(archive).toBeFocused();
    await expect(confirm).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(keep).toBeFocused();
    await page.getByRole("tab",{name:"Explore"}).click();
    await page.getByRole("tab",{name:"Profile"}).click();
    await expect(archive).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(fixture.writes).toEqual([]);
  });
}

for(const width of [320,390]){
  test(`${width}px dependent archive reports the verified outcome without losing the user's place`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    const other={id:"sample-other",name:"Another sample profile"};
    const confirmed=width===320;
    const target=endpoint+"/"+dependent.id;
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    const fixture=await setup(page,n=>({json:{items:n===1||!confirmed?[other,dependent]:[other]}}),async request=>{
      expect(new URL(request.url()).pathname).toBe(target);
      expect(request.method()).toBe("DELETE");
      expect(request.headers().authorization).toBe("Bearer "+account.access_token);
      await held;
      return confirmed?{status:204}:{status:503,json:{message:"Archive response unknown"}};
    });
    await signIn(page);
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const archive=page.getByRole("button",{name:"Archive "+dependent.name,exact:true});
    const draft=page.getByRole("textbox",{name:"Dependent name",exact:true});
    const consent=page.getByRole("checkbox",{name:/I confirm I have permission/});
    const add=page.getByRole("button",{name:"Add dependent",exact:true});
    const draftName="Unsaved synthetic person";
    await draft.fill(draftName);
    await consent.focus();
    await page.keyboard.press("Space");
    await expect(consent).toBeChecked();
    await archive.click();
    const confirm=page.getByRole("button",{name:"Confirm archive",exact:true});
    expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(fixture.writes).toEqual([]);
    try{
      if(confirmed){await confirm.focus();await page.keyboard.press("Enter");}
      else await confirm.tap();
      const busy=page.getByRole("button",{name:"Archiving profile…",exact:true});
      await expect(busy).toHaveAttribute("aria-busy","true");
      await expect(add).toBeDisabled();
      if(confirmed){
        await expect(busy).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect.poll(()=>fixture.writes.length).toBe(1);
    }finally{release();}
    const outcome=page.getByRole("heading",{name:confirmed?"Archive confirmed":"Archive not confirmed",exact:true});
    await expect(outcome).toBeVisible();
    if(confirmed){
      await expect(outcome).toBeFocused();
      await expect(page.getByText("Profile archived. Existing appointments stay booked.",{exact:true})).toBeVisible();
      await expect(archive).toHaveCount(0);
    }else{
      await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
      await expect(page.getByRole("heading",{name:"Archive confirmed",exact:true})).toHaveCount(0);
      await expect(archive).toBeVisible();
    }
    await expect(page.getByRole("button",{name:"Archive "+other.name,exact:true})).toBeVisible();
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await expect(draft).toHaveValue(draftName);
    await expect(consent).toBeChecked();
    await expect(add).toBeEnabled();
    await draft.fill("Different unsaved synthetic person");
    await expect(consent).not.toBeChecked();
    await expect(add).toBeDisabled();
    expect(fixture.writes).toHaveLength(1);
    if(!confirmed){
      await outcome.evaluate(node=>node.scrollIntoView({block:"center"}));
      await page.screenshot({path:info.outputPath("winterfell-profile-archive-outcome.png"),animations:"disabled"});
    }
  });
}

for(const width of [320,390]){
  test(`${width}px unanswered profile lookup offers explicit retry and discards withdrawn results`,async({page},info)=>{
    await page.setViewportSize({width,height:844});
    let release;
    const stale=new Promise(resolve=>{release=resolve;});
    const fixture=await setup(page,n=>n===1?stale:{json:{items:[]}});
    await signIn(page);
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const retry=page.getByRole("button",{name:"Retry profiles",exact:true});
    try{
      await expect.poll(()=>fixture.reads.length).toBe(1);
      await expect(page.getByText("Loading dependent profiles.",{exact:true})).toBeVisible();
      await page.clock.fastForward(10_100);
      await expect(page.getByRole("alert").filter({hasText:"Dependent profiles are unavailable."})).toBeVisible();
      await expect(retry).toBeVisible();
      expect(fixture.reads).toHaveLength(1);
      expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
      await retry.focus();
      if(width===390){
        await retry.evaluate(node=>node.scrollIntoView({block:"center"}));
        await page.screenshot({path:info.outputPath("winterfell-mobile-dependent-timeout.png"),animations:"disabled"});
      }
      await page.keyboard.press("Enter");
      await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
      await expect(retry).toBeFocused();
    }finally{release({json:{items:[dependent]}});}
    await expect(page.getByText(dependent.name,{exact:true})).toHaveCount(0);
    expect(fixture.reads).toHaveLength(2);
    expect(fixture.writes).toEqual([]);
  });
}

for(const width of [320,390])test(`Refresh profiles clears stale archive review and won't guess an empty list at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:810});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[dependent]}}:n===2?pending:{json:{items:[]}});
  await signIn(page);
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const name=page.getByRole("textbox",{name:"Dependent name",exact:true});
  const archive=page.getByRole("button",{name:"Archive "+dependent.name,exact:true});
  const confirm=page.getByRole("button",{name:"Confirm archive",exact:true});
  const refresh=page.getByRole("button",{name:"Refresh profiles",exact:true});
  const empty=page.getByText("No active dependent profiles.",{exact:true});
  const add=page.getByRole("button",{name:"Add dependent",exact:true});
  const update=width===320?{json:{items:[]}}:{status:503,json:{}};
  try{
    await name.fill("Synthetic unsaved draft");
    await archive.press("Enter");
    await expect(confirm).toBeVisible();
    await refresh.focus();
    const box=await refresh.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    expect(await refresh.evaluate(node=>{
      const {x,y,width,height}=node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x+width/2,y+height/2));
    })).toBe(true);
    await page.keyboard.press("Enter");
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-busy","true");
    await expect(confirm).toHaveCount(0);
    await expect(add).toHaveCount(0);
    await expect(empty).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release(update);}
  if(width===390){
    await expect(page.getByRole("alert").filter({hasText:"Dependent profiles are unavailable."})).toBeVisible();
    await expect(empty).toHaveCount(0);
    const retry=page.getByRole("button",{name:"Retry profiles",exact:true});
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
  }
  await expect(empty).toBeVisible();
  await expect(name).toHaveValue("Synthetic unsaved draft");
  await expect(archive).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(fixture.reads).toHaveLength(width===320?2:3);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px a nonmatching create receipt requires read-only profile reconciliation`,async({page})=>{
  await page.setViewportSize({width,height:810});
  const requested="New synthetic household member";
  const receipt=width===320?{id:"misread",name:"Unexpected receipt name"}:{id:dependent.id.toUpperCase(),name:requested};
  let release;
  const checking=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[dependent]}}:checking,()=>({status:201,json:receipt}));
  await signIn(page);
  await page.addStyleTag({content:'[role="button"] > [dir],[role="checkbox"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const name=page.getByRole("textbox",{name:"Dependent name",exact:true});
  const authority=page.getByRole("checkbox",{name:/I confirm I have permission/});
  const add=page.getByRole("button",{name:"Add dependent",exact:true});
  await name.fill(requested);
  await authority.press("Space");
  await expect(authority).toBeChecked();
  const box=await add.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await add.press("Enter");
    await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
    await expect(page.getByText("Dependent profile added.",{exact:true})).toHaveCount(0);
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await expect(add).toHaveCount(0);
    expect(fixture.writes).toEqual([{method:"POST",body:{name:requested,confirm_authority:true}}]);
  }finally{release({json:{items:[dependent,{id:"verified-new",name:requested}]}});}
  await expect(page.getByRole("button",{name:"Archive "+requested,exact:true})).toBeVisible();
  await expect(page.getByText("Dependent profile added.",{exact:true})).toHaveCount(0);
  await expect(authority).not.toBeChecked();
  await expect(add).toBeDisabled();
  expect(fixture.writes).toHaveLength(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
