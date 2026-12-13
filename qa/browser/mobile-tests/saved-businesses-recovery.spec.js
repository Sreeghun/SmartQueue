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

async function setup(page,respond,advancing=false,writeReply=()=>({json:{saved:true}})){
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
      return route.fulfill(await writeReply()); // defaults to contradicting the explicit Remove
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

for(const width of [320,390])test(`${width}px leaving Explore retires a saved lookup before a late result can open a sheet`,async({page})=>{
  await page.setViewportSize({width,height:810});
  const long={...item,name:"SyntheticSavedBusinessWithALongUnbrokenNameForNarrowViewport"};
  const f=await setup(page,()=>({json:[long]}),true);
  const counts={catalog:0,profile:0},aborted=[];
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  function part(url){
    if(url.pathname.endsWith(`/businesses/${long.id}/profile`))return "profile";
    if(url.pathname.endsWith("/schedule/catalog")&&url.searchParams.get("tenant_id")===long.id&&!url.searchParams.has("day"))return "catalog";
    return null;
  }
  page.on("requestfailed",req=>{
    const name=part(new URL(req.url()));
    if(name)aborted.push(name);
  });
  await page.route("**/api/v1/**",async route=>{
    const kind=part(new URL(route.request().url()));
    if(!kind)return route.fallback();
    if(++counts[kind]===1)await held;
    await route.fulfill({json:kind==="profile"?{...long,timezone:"UTC"}:[]}).catch(()=>undefined);
  });
  try{
    await signIn(page);
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
    const open=page.getByRole("button",{name:"View availability for "+long.name,exact:true});
    const remove=page.getByRole("button",{name:"Remove "+long.name+" from saved",exact:true});
    await open.scrollIntoViewIfNeeded();
    const boxes=await Promise.all([open.boundingBox(),remove.boundingBox()]);
    expect(boxes[0].y+boxes[0].height).toBeLessThanOrEqual(boxes[1].y);
    for(const control of [open,remove])expect(await control.evaluate(node=>{
      const r=node.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(node);
      return [...range.getClientRects()].every(x=>x.left>=r.left-1&&x.right<=r.right+1);
    })).toBe(true);
    await open.press("Enter");
    await expect.poll(()=>({...counts})).toEqual({catalog:1,profile:1});
    await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
    await expect.poll(()=>aborted.slice().sort()).toEqual(["catalog","profile"]);
    release();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(open).toBeEnabled();
    expect(counts).toEqual({catalog:1,profile:1});
    await open.press("Enter");
    await expect(page.getByRole("dialog").getByRole("heading",{name:long.name,exact:true})).toBeVisible();
    expect(counts).toEqual({catalog:2,profile:2});
    expect(f.writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }finally{
    release();
    await page.unrouteAll({behavior:"wait"});
  }
});

for(const width of [320,390])test(`${width}px an unavailable saved business can be checked again without opening or changing it`,async({page})=>{
  await page.setViewportSize({width,height:790});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const hiddenName="Nonpublic synthetic studio name";
  const fixture=await setup(page,n=>n===1?{json:[{...item,name:hiddenName,category:"unavailable"}]}:pending);
  await signIn(page);
  await expect(page.getByText("Unavailable business",{exact:true})).toBeVisible();
  await expect(page.getByText(hiddenName,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:/View availability for/})).toHaveCount(0);
  const status=page.getByText("Availability is not listed for this saved business.",{exact:true});
  const refresh=page.getByRole("button",{name:"Reload saved businesses",exact:true});
  const available=page.getByRole("button",{name:"View availability for "+item.name,exact:true});
  const catalogBefore=fixture.catalog();
  try{
    await expect(status).toBeVisible();
    await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
    await expect(status).toHaveCSS("font-size","26px");
    await expect(refresh).toBeVisible();
    expect((await refresh.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await refresh.press("Enter");
    await expect(refresh).toBeFocused();
    await expect(refresh).toHaveAttribute("aria-busy","true");
    await expect(status).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release({json:[item]});}
  await expect(available).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(fixture.catalog()).toBe(catalogBefore);
  expect(fixture.reads).toEqual(["Bearer mock-first","Bearer mock-first"]);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px verified empty Saved businesses offers a keyboard path to existing results`,async({page})=>{
  await page.setViewportSize({width,height:790});
  const fixture=await setup(page,()=>({json:[]}));
  await signIn(page);
  const query=page.getByRole("textbox",{name:"Search",exact:true});
  await query.fill("Independent");
  await expect(page.getByText("Save a business from its availability screen.",{exact:true})).toBeVisible();
  const browse=page.getByRole("button",{name:"Browse business results",exact:true});
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await expect(browse).toBeVisible();
  await expect(browse.getByText("Browse business results",{exact:true})).toHaveCSS("font-size","26px");
  expect((await browse.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const reads=fixture.catalog();
  await browse.press("Enter");
  const results=page.getByRole("heading",{name:"Business results",exact:true});
  await expect(results).toBeFocused();
  await expect(results).toBeInViewport();
  await page.keyboard.press("Tab");
  const availability=page.getByRole("button",{name:"Explore availability",exact:true});
  await expect(availability).toBeFocused();
  await expect(availability.locator("..").getByText(slot.business,{exact:true})).toBeVisible();
  await expect(query).toHaveValue("Independent");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(fixture.catalog()).toBe(reads);
  expect(fixture.reads).toEqual(["Bearer mock-first"]);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px removing a saved business keeps keyboard context while its list is rechecked`,async({page})=>{
  await page.setViewportSize({width,height:790});
  let finishWrite,finishRead;
  const write=new Promise(resolve=>{finishWrite=resolve;});
  const read=new Promise(resolve=>{finishRead=resolve;});
  const long={...item,name:"Synthetic saved studio with a deliberately long business name"};
  const f=await setup(page,n=>n===1?{json:[long]}:read,false,()=>write);
  await signIn(page);
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const remove=page.getByRole("button",{name:"Remove "+long.name+" from saved",exact:true});
  const heading=page.getByRole("heading",{name:"Saved businesses",exact:true});
  try{
    await remove.press("Enter");
    await expect.poll(()=>f.writes.length).toBe(1);
    await expect(remove).toHaveCount(0);
    await expect(heading).toBeFocused({timeout:2500});
    await expect(heading).toBeInViewport();
    await page.keyboard.press("Enter");
    expect(f.writes).toHaveLength(1);
    expect(f.reads).toHaveLength(1);
    finishWrite({json:{saved:false}});
    await expect.poll(()=>f.reads.length).toBe(2);
    await expect(heading).toBeFocused();
  }finally{
    finishWrite({json:{saved:false}});
    finishRead({json:[]});
  }
  await expect(page.getByText("Save a business from its availability screen.",{exact:true})).toBeVisible();
  await expect(heading).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button",{name:"Browse business results",exact:true})).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(f.writes).toEqual([{path:endpoint+"/"+long.id,method:"POST",body:{saved:false},token:"Bearer mock-first"}]);
  expect(f.reads).toHaveLength(2);
});
