import {expect,test} from "@playwright/test";

const bookingSlot={
  id:"slot-date-fixture",tenant_id:"31883db4-e390-4d0c-9b74-20bee9a960ff",business:"Sample wellness studio",
  category:"salon",service:"Consultation",professional:"Sample professional",specialty:"Wellness",
  timezone:"Asia/Kolkata",branch_name:"Sample branch",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,starts_at:"2026-12-12T10:00:00Z",ends_at:"2026-12-12T10:30:00Z",
  estimated_start:"2026-12-12T10:00:00Z",estimated_finish:"2026-12-12T10:30:00Z",upper_finish:"2026-12-12T10:30:00Z",
};

for(const width of [320,390]){
  test(`visit date stays readable while keyboard navigation changes only the date at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog"))return route.fulfill({json:[bookingSlot]});
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    const dialog=page.getByRole("dialog");
    const date=dialog.getByText("2026-12-12",{exact:true});
    const next=dialog.getByRole("button",{name:"Next",exact:true});
    await expect(date).toBeVisible();
    await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:29px!important;line-height:1.4!important}'});
    await expect(date).toHaveCSS("font-size","29px");
    await date.evaluate(node=>node.scrollIntoView({block:"center"}));
    await expect(date).toBeInViewport();
    await expect(next).toBeInViewport();
    const dateLayout=await date.evaluate(node=>{
      const range=document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects(),r=>({left:r.left,right:r.right}));
    });
    expect(dateLayout).toHaveLength(1);
    expect(dateLayout[0].left).toBeGreaterThanOrEqual(0);
    expect(dateLayout[0].right).toBeLessThanOrEqual(width);
    const dateBox=await date.boundingBox(),nextBox=await next.boundingBox();
    expect(nextBox.y).toBeGreaterThanOrEqual(dateBox.y+dateBox.height);
    expect(nextBox.height).toBeGreaterThanOrEqual(44);
    if(width===390){
      const headingBox=await dialog.getByText("Select your visit date",{exact:true}).boundingBox();
      await page.screenshot({path:info.outputPath("synthetic-visit-date-navigation.png"),
        clip:{x:dateBox.x,y:headingBox.y,width:dateBox.width,height:nextBox.y+nextBox.height-headingBox.y}});
    }
    await next.press("Enter");
    await expect(next).toBeFocused();
    await expect(dialog.getByText("2026-12-13",{exact:true})).toBeVisible();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}

for(const width of [320,390])test(`${width}px selected booking dates stay keyboard-readable across the year boundary`,async({page})=>{
  await page.setViewportSize({width,height:760});
  await page.clock.setFixedTime(new Date("2026-12-30T09:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    const requested=url.searchParams.get("day");
    if(requested)reads.push(requested);
    const day=requested??"2026-12-31";
    return route.fulfill({json:[{...bookingSlot,id:"fixture-"+day,
      starts_at:day+"T10:00:00Z",ends_at:day+"T10:30:00Z",
      estimated_start:day+"T10:00:00Z",estimated_finish:day+"T10:30:00Z",upper_finish:day+"T10:30:00Z"}]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const dialog=page.getByRole("dialog");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:29px!important;line-height:1.4!important}'});
  const december=dialog.getByRole("button",{name:/Thu.*31.*Dec|Thu.*Dec.*31/i});
  const january=dialog.getByRole("button",{name:/Fri.*1.*Jan|Fri.*Jan.*1/i});
  await expect(dialog.getByText("2026-12-31",{exact:true})).toBeVisible();
  await expect(december).toHaveAttribute("aria-pressed","true");
  await expect(january).toHaveAttribute("aria-pressed","false");
  await january.press("Enter");
  await expect(january).toBeFocused();
  await expect(january).toHaveAttribute("aria-pressed","true");
  await expect(december).toHaveAttribute("aria-pressed","false");
  await expect(dialog.getByText("2027-01-01",{exact:true})).toHaveAttribute("aria-live","polite");
  await expect.poll(()=>reads).toEqual(["2026-12-31","2027-01-01"]);
  expect((await january.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
  expect(writes).toEqual([]);
});
