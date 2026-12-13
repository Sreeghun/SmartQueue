import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const day="2026-12-12";
function slot(id,professional,branch,time){
  const start=day+"T"+time+":00:00Z",end=day+"T"+time+":30:00Z";
  return {id,tenant_id:tenant,professional_id:"pro-"+id,business:"Synthetic Wellness Studio",category:"salon",
    service:"Consultation",professional,specialty:"Preventive care",timezone:"Asia/Kolkata",branch_name:branch,
    allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};
}
const northEarly=slot("north-early","North clinician","North Branch","08");
const northLate=slot("north-late","Late clinician","North Branch","11");
const south=slot("south","South clinician","South Branch","08");
const recovery="Your selected professional has no matching times. Choose Any available or another professional to see other times.";
const withdrawn="Your selected time is no longer available. Select a new time to continue.";
test.use({hasTouch:true,reducedMotion:"reduce"});

for(const width of [320,390]){
  test(`${width}px branch and finish filters remain scoped when a selected professional goes unavailable`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
    let rows=[northEarly,northLate,south],reads=0;
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog")){
        if(url.searchParams.get("day"))reads++;
        return route.fulfill({json:rows});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("button",{name:"North Branch",exact:true}).click();
    const any=dialog.getByRole("button",{name:"Any available",exact:true});
    await dialog.getByRole("textbox",{name:"Show times estimated to finish by (HH:MM)",exact:true}).fill("14:00");
    await dialog.getByRole("button",{name:"Apply finish-by filter",exact:true}).click();
    await expect(dialog.getByText("Late clinician",{exact:true})).toHaveCount(0);
    await expect(dialog.getByText("South clinician",{exact:true})).toHaveCount(0);
    await dialog.getByRole("button",{name:"Clear finish-by filter",exact:true}).click();
    await expect(dialog.getByText("Late clinician",{exact:true})).toBeVisible();
    await dialog.getByText("North clinician",{exact:true}).click();
    const early=dialog.getByRole("button",{name:/North clinician.*Consultation.*North Branch/});
    await early.click();
    await expect(dialog.getByText("Your reservation",{exact:true})).toBeVisible();

    rows=[northLate,south];
    const count=reads;
    await page.clock.fastForward(16_000);
    await expect.poll(()=>reads).toBeGreaterThan(count);
    await expect(dialog.getByText(recovery,{exact:true})).toBeVisible();
    await expect(dialog.getByText(withdrawn,{exact:true})).toBeVisible();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    await expect(dialog.getByRole("button",{name:/Late clinician.*Consultation.*North Branch/})).toHaveCount(0);
    await any.evaluate(node=>node.scrollIntoView({block:"center"}));
    expect((await any.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-professional-refresh-fallback.png"),animations:"disabled"});

    rows=[northEarly,northLate,south];
    const beforeRestore=reads;
    await page.clock.fastForward(16_000);
    await expect.poll(()=>reads).toBeGreaterThan(beforeRestore);
    await expect(early).toHaveAttribute("aria-pressed","false");
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    if(width===320){await any.focus();await page.keyboard.press("Enter");}else await any.tap();
    await expect(dialog.getByRole("button",{name:/Late clinician.*Consultation.*North Branch/})).toBeVisible();
    await expect(dialog.getByRole("button",{name:/South clinician.*Consultation.*South Branch/})).toHaveCount(0);
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}

for(const width of [320,390])test(`${width}px Show times for a scoped professional lands at the unselected time choices`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  const writes=[],queries=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET"){writes.push(url.pathname);return route.fulfill({status:501});}
    if(url.pathname.endsWith("/schedule/catalog")){
      if(url.searchParams.get("day"))queries.push([url.searchParams.get("day"),url.searchParams.get("tenant_id")]);
      return route.fulfill({json:[northEarly,northLate,south].map((row,index)=>({
        ...row,professional_id:`41773db4-e390-4d0c-9b74-20bee9a960f${index}`,
      }))});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const dialog=page.getByRole("dialog");
  const north=dialog.getByRole("button",{name:"North Branch",exact:true});
  await north.press("Enter");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await dialog.getByRole("button",{name:"View professional summaries",exact:true}).press("Enter");
  await expect(dialog.getByRole("button",{name:"About South clinician",exact:true})).toHaveCount(0);
  await dialog.getByRole("button",{name:"About North clinician",exact:true}).press("Enter");
  const show=dialog.getByRole("button",{name:"Show times for North clinician",exact:true});
  await expect(show.getByText("Show times for North clinician",{exact:true})).toHaveCSS("font-size","26px");
  await show.press("Enter");
  const heading=dialog.getByRole("heading",{name:"03 / Choose your time",exact:true});
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(north).toHaveAttribute("aria-pressed","true");
  await page.keyboard.press("Tab");
  const first=dialog.getByRole("button",{name:/North clinician · Consultation · North Branch/});
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute("aria-pressed","false");
  await expect(dialog.getByRole("button",{name:/Late clinician · Consultation · North Branch/})).toHaveCount(0);
  await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
  expect(queries).toEqual([[day,tenant]]);
  expect(writes).toEqual([]);
});
