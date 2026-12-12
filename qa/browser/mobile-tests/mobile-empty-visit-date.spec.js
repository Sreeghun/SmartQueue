import {expect,test} from "@playwright/test";

const day="2026-12-12",nextDay="2026-12-13",tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const slot=(date)=>({
  id:"sample-slot-"+date,tenant_id:tenant,business:"Sample wellness studio",
  category:"salon",service:"Consultation",professional:"Sample professional",specialty:"Wellness",
  timezone:"Asia/Kolkata",branch_name:"Sample branch",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,starts_at:date+"T10:00:00Z",ends_at:date+"T10:30:00Z",
  estimated_start:date+"T10:00:00Z",estimated_finish:date+"T10:30:00Z",upper_finish:date+"T10:30:00Z",
});

test.use({reducedMotion:"reduce"});
for(const width of [320,390]){
  test(`Recover from a verified empty visit date without changing it at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:780});
    await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
    const reads=[],writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url()),params=url.searchParams;
      if(req.method()!=="GET")writes.push(url.pathname);
      if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
      const requestedDay=params.get("day");
      if(!requestedDay)return route.fulfill({json:[slot(day)]});
      reads.push([params.get("tenant_id"),requestedDay,params.get("service")]);
      if(reads.length===1)return route.fulfill({json:{items:[]}});
      return route.fulfill({json:requestedDay===nextDay?[slot(nextDay)]:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
    const service=page.getByRole("textbox",{name:"Search by service",exact:true});
    await service.fill("Consultation");
    await page.getByRole("button",{name:"Find service",exact:true}).press("Enter");
    await expect(page.getByText("Next available service: Consultation")).toBeVisible();
    await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
    const dialog=page.getByRole("dialog");
    const back=dialog.getByRole("button",{name:"Back to visit dates",exact:true});
    const empty=dialog.getByText("No available times for this date with the current search.");
    const date=dialog.getByRole("heading",{name:"Select your visit date",exact:true});
    const filter=dialog.getByText("Showing services matching Consultation", {exact:true});
    await expect(dialog.getByRole("alert").filter({hasText:"Availability could not be read."})).toBeVisible();
    await expect(empty).toHaveCount(0);
    await expect(back).toHaveCount(0);
    await dialog.getByRole("button",{name:"Check this date again",exact:true}).press("Enter");
    await expect(empty).toHaveAttribute("aria-live","polite");
    await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
    await expect(empty).toHaveCSS("font-size","26px");
    expect(reads).toEqual([[tenant,day,"Consultation"],[tenant,day,"Consultation"]]);
    await back.focus();
    const box=await back.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    expect(await back.evaluate(node=>{
      const {x,y,width,height}=node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x+width/2,y+height/2));
    })).toBe(true);
    if(width===390)await empty.locator("..").screenshot({path:info.outputPath("mobile-empty-visit-date.png")});
    await page.keyboard.press("Enter");
    await expect(date).toBeFocused();
    await expect(date).toBeInViewport();
    await expect(dialog.getByText(day,{exact:true})).toBeVisible();
    await expect(filter).toBeVisible();
    expect(reads).toHaveLength(2);
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    await dialog.getByRole("button",{name:"Next",exact:true}).press("Enter");
    await expect(dialog.getByText(nextDay,{exact:true})).toBeVisible();
    await expect(dialog.getByRole("button",{name:/Sample professional · Consultation · Sample branch/})).toBeVisible();
    await expect(empty).toHaveCount(0);
    await expect(back).toHaveCount(0);
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(reads).toHaveLength(3);
    expect(reads.at(-1)).toEqual([tenant,nextDay,"Consultation"]);
    expect(writes).toEqual([]);
  });
}
