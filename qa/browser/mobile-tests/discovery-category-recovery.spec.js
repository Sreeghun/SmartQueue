import {expect,test} from "@playwright/test";

for(const width of [320,390])test("Explore keeps a chosen category visible when results change at "+width,async({page},testInfo)=>{
  await page.setViewportSize({width,height:800});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const start=day+"T08:00:00Z",end=day+"T08:30:00Z";
  const slot=(category,business)=>({id:category,tenant_id:category,service_id:"fixture-service",professional_id:"fixture-prof",
    business,category,timezone:"UTC",branch_name:"Fixture Branch",service:"Consultation",professional:"Fixture professional",specialty:"Synthetic",
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,
    allocation:"appointment",available:true,published:true});
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:401,json:{}});
    const service=url.searchParams.get("service"),area=url.searchParams.get("locality");
    reads.push([service,area]);
    return route.fulfill({json:area?[slot("salon","Sample Style Studio")]:
      service?[slot("clinic","Sample Care Studio"),slot("salon","Sample Style Studio")]:[slot("salon","Sample Style Studio")]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:24px!important;line-height:1.35!important}'});
  const service=page.getByRole("textbox",{name:"Search by service",exact:true});
  const area=page.getByRole("textbox",{name:"Search by area or city",exact:true});
  const choice=page.getByRole("button",{name:"clinic",exact:true});
  const all=page.getByRole("button",{name:"All",exact:true});
  await service.fill("Consultation");
  await page.getByRole("button",{name:"Find service",exact:true}).press("Enter");
  await choice.press("Enter");
  await expect(choice).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("Sample Care Studio",{exact:true}).and(page.locator(":not([aria-hidden=true] *)"))).toBeVisible();
  await expect(page.getByText("Sample Style Studio",{exact:true}).and(page.locator(":not([aria-hidden=true] *)"))).toHaveCount(0);
  await area.fill("North");
  await page.getByRole("button",{name:"Find area",exact:true}).press("Enter");
  await expect(page.getByText("No available appointments found.",{exact:true})).toBeVisible();
  await expect(choice).toBeVisible();
  await expect(choice).toHaveAttribute("aria-pressed","true");
  await choice.scrollIntoViewIfNeeded();
  const box=await choice.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width);
  if(width===390)await choice.locator("..").screenshot({path:testInfo.outputPath("winterfell-explore-category.png")});
  const before=reads.length;
  await all.press("Enter");
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("Sample Style Studio",{exact:true}).and(page.locator(":not([aria-hidden=true] *)"))).toBeVisible();
  await expect(service).toHaveValue("Consultation");
  await expect(area).toHaveValue("North");
  expect(reads.length).toBe(before);
  expect(reads.at(-1)).toEqual(["Consultation","North"]);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
