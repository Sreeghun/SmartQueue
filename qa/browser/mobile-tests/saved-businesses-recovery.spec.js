import {expect,test} from "@playwright/test";

const item={id:"0cc50087-9bc1-4a40-aefd-1e3a117038bd",name:"Synthetic Saved Studio",category:"salon"};
const id="31883db4-e390-4d0c-9b74-20bee9a960ff",date="2026-12-12",start=date+"T10:00:00Z",end=date+"T10:30:00Z";
const slot={id:"fixture-slot",tenant_id:id,business:"Independent Explore Studio",category:"salon",service:"Sample service",
  professional:"Sample Stylist",specialty:"",timezone:"UTC",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};
const accounts=["first","second"].map(key=>({access_token:"mock-"+key,user_id:key,expires_at:"2026-12-11T10:00:00Z"}));
const endpoint="/api/v1/account/favorites";

async function signIn(page){
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore"}).click();
}

async function setup(page,respond,advancing=false){
  const time=new Date("2026-12-10T10:00:00Z");
  if(advancing)await page.clock.install({time});else await page.clock.setFixedTime(time);
  const writes=[],reads=[];let login=0,catalog=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:accounts[login++]});
    if(path.endsWith("/auth/logout"))return route.fulfill({status:204});
    if(path===endpoint){
      reads.push(req.headers().authorization);
      return route.fulfill(await respond(reads.length,reads.at(-1)));
    }
    if(path.startsWith(endpoint+"/")){
      writes.push({path,method:req.method(),body:req.postDataJSON(),token:req.headers().authorization});
      return route.fulfill({json:{saved:true}}); // deliberately contradicts the explicit Remove
    }
    if(path.endsWith("/schedule/catalog")){catalog++;return route.fulfill({json:[slot]});}
    if(path.includes("/schedule/"))return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto("/");
  return {writes,reads,catalog:()=>catalog};
}

test.use({reducedMotion:"reduce"});

test("320px malformed favorites do not crash Explore; read-only retry keeps focus and can verify empty",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[]}}:pending);
  await signIn(page);
  const retry=page.getByRole("button",{name:"Reload saved businesses",exact:true});
  await expect(retry).toBeVisible();
  await expect(page.getByRole("button",{name:"Explore availability",exact:true}).locator("..").getByText(slot.business,{exact:true})).toBeVisible();
  await expect(page.getByText("Save a business from its availability screen.",{exact:true})).toHaveCount(0);
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Saved businesses",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-saved-businesses-recovery.png"),animations:"disabled"});
  const readsBefore=fixture.catalog();
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release({json:[]});}
  await expect(page.getByText("Save a business from its availability screen.",{exact:true})).toBeVisible();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(retry).toHaveCount(0);
  expect(fixture.catalog()).toBe(readsBefore);
  expect(fixture.writes).toEqual([]);
});

test("390px unconfirmed remove never retries itself; late private rows cannot reach the next account",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,(n,auth)=>auth==="Bearer mock-second"?{json:[]}:n===1?{json:[item]}:pending);
  await signIn(page);
  const remove=page.getByRole("button",{name:"Remove "+item.name+" from saved",exact:true});
  await remove.click();
  await expect(page.getByText("Change not confirmed. Reload saved businesses to check.",{exact:true})).toBeVisible();
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("button",{name:"View availability for "+item.name,exact:true})).toHaveCount(0);
  expect(fixture.reads).toEqual(["Bearer mock-first"]);
  await page.getByRole("button",{name:"Reload saved businesses",exact:true}).click();
  try{
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await page.getByRole("tab",{name:"Profile"}).click();
    await page.getByRole("button",{name:"Sign out",exact:true}).click();
    await signIn(page);
    await expect(page.getByText("Save a business from its availability screen.",{exact:true})).toBeVisible();
  }finally{release({json:[item]});}
  await expect(page.getByText(item.name,{exact:true})).toHaveCount(0);
  expect(fixture.writes).toEqual([{path:endpoint+"/"+item.id,method:"POST",body:{saved:false},token:"Bearer mock-first"}]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for(const width of [320,390]){
  test(`${width}px saved availability retry keeps focus and removal cancels a pending lookup`,async({page},info)=>{
    await page.setViewportSize({width,height:820});
    const fixture=await setup(page,n=>({json:n===1?[item]:[]}));
    let profileReads=0,catalogReads=0;
    let settled;const delivered=new Promise(resolve=>{settled=resolve;});
    let release;const pending=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const url=new URL(route.request().url());
      if(url.pathname.endsWith(`/businesses/${item.id}/profile`)){
        profileReads++;
        return route.fulfill({json:{...item,timezone:"UTC"}});
      }
      if(url.pathname.endsWith("/schedule/catalog")&&url.searchParams.get("tenant_id")===item.id){
        catalogReads++;
        if(catalogReads===1)return route.fulfill({status:503,json:{}});
        await pending;
        try{await route.fulfill({json:[]});}catch{/* client cancelled the request */}finally{settled();}
        return;
      }
      return route.fallback();
    });
    await signIn(page);
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const open=page.getByRole("button",{name:"View availability for "+item.name,exact:true});
    const remove=page.getByRole("button",{name:"Remove "+item.name+" from saved",exact:true});
    await open.focus();await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({hasText:"Could not open this business. Try again."})).toBeVisible();
    await expect(open).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Checking available appointments.",{exact:true})).toBeVisible();
    await expect(open).toBeFocused();
    await expect(open).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>catalogReads).toBe(2);
    expect(profileReads).toBe(2);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.getByText(item.name,{exact:true}).locator("..").screenshot({path:info.outputPath("winterfell-mobile-saved-lookup.png"),animations:"disabled"});
    try{
      await remove.focus();await page.keyboard.press("Enter");
      await expect.poll(()=>fixture.writes.length).toBe(1);
      await expect(page.getByText("Change not confirmed. Reload saved businesses to check.",{exact:true})).toBeVisible();
    }finally{release();}
    await delivered;
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Checking available appointments.",{exact:true})).toHaveCount(0);
    expect(fixture.writes[0].body).toEqual({saved:false});
  });
}

for(const width of [320,390])test(`Saved availability ends incomplete reads before an explicit retry at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:810});
  const fixture=await setup(page,()=>({json:[item]}),true);
  const counts={profile:0,catalog:0};
  const aborted=[];
  function part(url){
    if(url.pathname.endsWith(`/businesses/${item.id}/profile`))return "profile";
    if(url.pathname.endsWith("/schedule/catalog")&&url.searchParams.get("tenant_id")===item.id&&!url.searchParams.has("day"))return "catalog";
    return null;
  }
  page.on("requestfailed",req=>{
    const kind=part(new URL(req.url()));
    if(kind)aborted.push(kind);
  });
  let releaseProfile,releaseCatalog;
  const firstProfile=new Promise(resolve=>{releaseProfile=resolve;});
  const firstCatalog=new Promise(resolve=>{releaseCatalog=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const kind=part(new URL(route.request().url()));
    if(!kind)return route.fallback();
    if(++counts[kind]===1){
      const response=await (kind==="profile"?firstProfile:firstCatalog);
      await route.fulfill(response).catch(()=>undefined);
      return;
    }
    return route.fulfill({json:kind==="profile"?{...item,timezone:"UTC"}:[]});
  });
  try{
    await signIn(page);
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const open=page.getByRole("button",{name:"View availability for "+item.name,exact:true});
    await open.press("Enter");
    await expect(open).toHaveAttribute("aria-busy","true");
    await expect.poll(()=>({...counts})).toEqual({profile:1,catalog:1});
    if(width===320)await page.clock.fastForward(12_001);
    else releaseCatalog({status:503,json:{}});
    const message=width===320
      ?"Availability check timed out. Use View availability to try again."
      :"Could not open this business. Try again.";
    const alert=page.getByRole("alert").filter({hasText:message});
    await expect(alert).toBeVisible();
    await expect.poll(()=>aborted.slice().sort()).toEqual(width===320?["catalog","profile"]:["profile"]);
    await expect(open).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await open.evaluate(node=>node.scrollIntoView({block:"center"}));
    const box=await open.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    await page.keyboard.press("Enter");
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByRole("heading",{name:item.name,exact:true})).toBeVisible();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(counts).toEqual({profile:2,catalog:2});
    expect(fixture.writes).toEqual([]);
  }finally{
    releaseCatalog({json:[]});
    releaseProfile({json:{...item,timezone:"UTC"}});
    await page.unrouteAll({behavior:"wait"});
  }
});
