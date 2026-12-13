import {expect,test} from "@playwright/test";

for(const width of [320,390])test("Explore no-match recheck and focused clearing preserve other choices at "+width,async({page})=>{
  await page.setViewportSize({width,height:790});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const start=day+"T08:00:00Z",end=day+"T08:30:00Z";
  const slot={id:"recovery-slot",tenant_id:"recovery-tenant",service_id:"fixture-service",professional_id:"fixture-prof",
    business:"Fixture Studio",category:"salon",timezone:"UTC",branch_name:"Fixture Branch",service:"Consultation",
    professional:"Fixture professional",specialty:"Synthetic",starts_at:start,ends_at:end,estimated_start:start,
    estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};
  const reads=[],writes=[];
  let combined=0,release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),q=url.searchParams;
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      reads.push([q.get("service"),q.get("locality"),q.get("visit_day"),q.get("finish_by")]);
      if(q.has("service")&&q.has("locality")&&q.has("finish_by")){
        combined++;
        if(combined===1)return route.fulfill({status:503,json:{}});
        if(combined===2){await pending;return route.fulfill({json:[]});}
      }
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({status:401,json:{}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  const text=page.getByRole("textbox",{name:"Search",exact:true});
  const service=page.getByRole("textbox",{name:"Search by service",exact:true});
  const area=page.getByRole("textbox",{name:"Search by area or city",exact:true});
  const date=page.getByRole("textbox",{name:"Visit date (YYYY-MM-DD)",exact:true});
  const finish=page.getByRole("textbox",{name:"Estimated finish by across businesses (HH:MM)",exact:true});
  const result=page.getByRole("button",{name:"Explore availability",exact:true});
  const retry=page.getByRole("button",{name:"Retry search",exact:true});
  const empty=page.getByText("No available appointments found.",{exact:true});
  const priceOrder=page.getByRole("radio",{name:"Lowest listed service price",exact:true});
  await text.fill("Fixture");
  await service.fill("Consultation");
  await page.getByRole("button",{name:"Find service",exact:true}).click();
  await area.fill("North");
  await page.getByRole("button",{name:"Find area",exact:true}).click();
  await date.fill(day);
  await page.getByRole("button",{name:"Apply visit date",exact:true}).click();
  await finish.fill("10:00");
  await priceOrder.click();
  await page.getByRole("button",{name:"Apply discovery finish-by filter",exact:true}).click();
  await expect(retry).toBeVisible();
  await expect(result).toHaveCount(0);
  await expect(empty).toHaveCount(0);
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await retry.focus();
  const box=await retry.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await expect(page.getByText("Finding matching appointments.",{exact:true})).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(()=>combined).toBe(2);
    expect(reads.at(-1)).toEqual(["Consultation","North",day,"10:00"]);
  }finally{release();}
  const clearBusiness=page.getByRole("button",{name:"Clear business search",exact:true});
  await expect(empty).toBeVisible();
  await expect(clearBusiness).toHaveCount(0);
  await expect(retry).toBeFocused();
  await expect(text).toHaveValue("Fixture");
  await expect(finish).toHaveValue("10:00");
  await expect(priceOrder).toBeChecked();

  await page.getByRole("button",{name:"Clear service filter",exact:true}).click();
  await expect(service).toBeFocused();
  await expect(service).toHaveValue("");
  await expect(result).toBeVisible();
  expect(reads.at(-1)).toEqual([null,"North",day,"10:00"]);
  await page.getByRole("button",{name:"Clear discovery finish-by filter",exact:true}).click();
  await expect(finish).toBeFocused();
  await expect(finish).toHaveValue("");
  await expect.poll(()=>reads.at(-1)).toEqual([null,"North",day,null]);

  const category=page.getByRole("button",{name:"salon",exact:true});
  await category.press("Enter");
  await text.fill("No such studio");
  await expect(empty).toBeVisible();
  await expect(page.getByText("There are results for your filters outside this business search.",{exact:true})).toBeVisible();
  const beforeClear=reads.slice();
  await clearBusiness.focus();
  const bounds=await clearBusiness.boundingBox();
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x+bounds.width).toBeLessThanOrEqual(width+1);
  expect(await clearBusiness.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("");
  await expect(result).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(area).toHaveValue("North");
  await expect(date).toHaveValue(day);
  await expect(priceOrder).toBeChecked();
  await expect(category).toHaveAttribute("aria-pressed","true");
  expect(reads).toEqual(beforeClear);
  await text.fill("No such studio");
  await expect(empty).toBeVisible();
  await page.getByRole("button",{name:"Clear advanced filters",exact:true}).click();
  await expect(service).toBeFocused();
  await expect(text).toHaveValue("No such studio");
  await expect(area).toHaveValue("");
  await expect(date).toHaveValue("");
  await expect(finish).toHaveCount(0);
  await expect(priceOrder).toBeChecked();
  expect(writes).toEqual([]);
});

for(const width of [320,390])test("stalled Explore search waits for retry with the same filters at "+width,async({page},testInfo)=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install();
  const filtered=[],writes=[];
  let release;
  const deferred=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      if(url.searchParams.has("service")){
        filtered.push(url.searchParams.get("service"));
        if(filtered.length===1)await deferred;
      }
      return route.fulfill({json:[]}).catch(()=>{});
    }
    return route.fulfill({status:401,json:{}});
  });
  try{
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore"}).click();
    await page.addStyleTag({content:'[role="button"] > [dir], [role="alert"]{font-size:24px!important;line-height:1.35!important}'});
    const field=page.getByRole("textbox",{name:"Search by service",exact:true});
    await field.fill("Consultation");
    await page.getByRole("button",{name:"Find service",exact:true}).press("Enter");
    await expect.poll(()=>filtered).toEqual(["Consultation"]);
    await expect(page.getByText("Finding matching appointments.",{exact:true})).toBeVisible();
    await page.clock.fastForward(12001);
    const alert=page.getByText("Search took too long. Retry with the same filters.",{exact:true});
    const retry=page.getByRole("button",{name:"Retry search",exact:true});
    await expect(alert).toBeVisible();
    await expect(field).toHaveValue("Consultation");
    await retry.focus();
    const box=await retry.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    release();
    await page.clock.fastForward(21000);
    expect(filtered).toEqual(["Consultation"]);
    await expect(alert).toBeVisible();
    await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
    await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
    await expect(alert).toBeVisible();
    expect(filtered).toEqual(["Consultation"]);
    if(width===390)await alert.locator("..").screenshot({path:testInfo.outputPath("winterfell-mobile-search-retry.png")});
    await retry.press("Enter");
    await expect.poll(()=>filtered).toEqual(["Consultation","Consultation"]);
    await expect(retry).toBeFocused();
    await expect(page.getByText("No available appointments found.",{exact:true})).toBeVisible();
    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }finally{release();}
});

for(const width of [320,390])test(`${width}px Explore only checks its scoped service search while visible`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
  const filtered=[],writes=[];
  let releaseLate,settleLate,releaseCurrent;
  const late=new Promise(resolve=>{releaseLate=resolve;});
  const lateSettled=new Promise(resolve=>{settleLate=resolve;});
  const current=new Promise(resolve=>{releaseCurrent=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    if(!url.searchParams.has("service"))return route.fulfill({json:[]});
    filtered.push(url.searchParams.get("service"));
    if(filtered.length===1){
      await late;return route.fulfill({status:503,json:{}}).catch(()=>{}).finally(settleLate);
    }
    await current;
    return route.fulfill({json:[]}).catch(()=>{});
  });
  try{
    await page.goto("/");
    const explore=page.getByRole("tab",{name:"Explore",exact:true});
    const home=page.getByRole("tab",{name:"Home",exact:true});
    await explore.press("Enter");
    const field=page.getByRole("textbox",{name:"Search by service",exact:true});
    await field.fill("Consultation");
    const find=page.getByRole("button",{name:"Find service",exact:true});
    await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
    await expect(find.getByText("Find service",{exact:true})).toHaveCSS("font-size","26px");
    await find.press("Enter");
    await expect.poll(()=>filtered).toEqual(["Consultation"]);
    await home.press("Enter");
    releaseLate();
    await lateSettled;
    await page.clock.fastForward(21_000);
    await expect(home).toBeFocused();
    expect(filtered, "No filter requests issued off Explore").toEqual(["Consultation"]);
    await explore.press("Enter");
    await expect(field).toHaveValue("Consultation");
    await expect(page.getByText("Finding matching appointments.",{exact:true})).toBeVisible();
    await expect(page.getByText(/Could not (?:refresh|load).*appointment/)).toHaveCount(0);
    await expect.poll(()=>filtered).toEqual(["Consultation","Consultation"]);
    releaseCurrent();
    await expect(page.getByText("No available appointments found.",{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(writes).toEqual([]);
  }finally{releaseLate();releaseCurrent();}
});

for(const width of [320,390])test(`${width}px Explore no-match can clear only category and reveal existing service results`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  const start="2026-12-12T08:00:00Z",end="2026-12-12T08:30:00Z";
  const hair={id:"salon-slot",tenant_id:"one-salon",service_id:"haircut",professional_id:"stylist",
    business:"Fixture Salon",category:"salon",timezone:"UTC",branch_name:"Studio Branch",service:"Haircut",
    professional:"Sample stylist",specialty:"Styling",starts_at:start,ends_at:end,estimated_start:start,
    estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};
  const health={...hair,id:"clinic-slot",tenant_id:"one-clinic",business:"Fixture Clinic",category:"clinic",service:"Consultation"};
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    const service=url.searchParams.get("service");
    reads.push(service);
    return route.fulfill({json:service==="Haircut"?[hair]:[hair,health]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  const business=page.getByRole("textbox",{name:"Search",exact:true});
  const service=page.getByRole("textbox",{name:"Search by service",exact:true});
  const clinic=page.getByRole("button",{name:"clinic",exact:true});
  const all=page.getByRole("button",{name:"All",exact:true});
  const sort=page.getByRole("radio",{name:"Lowest listed service price",exact:true});
  await business.fill("Fixture");
  await clinic.press("Enter");
  await sort.press("Space");
  await service.fill("Haircut");
  await page.getByRole("button",{name:"Find service",exact:true}).press("Enter");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await expect(page.getByText("No available appointments found.",{exact:true})).toBeVisible();
  const reset=page.getByRole("button",{name:"Show all categories",exact:true});
  await expect(reset).toBeVisible();
  await expect(reset.getByText("Show all categories",{exact:true})).toHaveCSS("font-size","26px");
  expect((await reset.boundingBox()).height).toBeGreaterThanOrEqual(44);
  const before=reads.slice();
  await reset.press("Enter");
  await expect(all).toBeFocused();
  await expect(all).toBeInViewport();
  await expect(all).toHaveAttribute("aria-pressed","true");
  await expect(clinic).toHaveAttribute("aria-pressed","false");
  await expect(sort).toBeChecked();
  await expect(business).toHaveValue("Fixture");
  await expect(service).toHaveValue("Haircut");
  const result=page.getByRole("button",{name:"Explore availability",exact:true});
  await expect(result.locator("..").getByText("Fixture Salon",{exact:true})).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(reads).toEqual(before);
  expect(writes).toEqual([]);
});
