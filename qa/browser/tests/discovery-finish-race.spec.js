import { expect, test } from "@playwright/test";

const day = "2030-01-08";
const start = day + "T08:00:00Z";
const end = day + "T08:30:00Z";
const slot = { id: "sample-slot", tenant_id: "sample-studio", service_id: "sample-service", business: "Sample Studio",
  category: "salon", service: "Haircut", professional: "Sample stylist", specialty: "Styling", timezone: "Asia/Kolkata",
  starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end, upper_finish: end,
  allocation: "appointment", available: true, published: true, duration_min: 30, buffer_min: 0,
  price_minor: 50000, price_currency: "INR" };

test.use({reducedMotion:"reduce"});
for(const [width,zoom] of [[320,200],[390,175]])test(`earlier cutoff response cannot replace latest finish search or select a slot at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.clock.setFixedTime(new Date("2030-01-07T10:00:00Z"));
  const reads=[],writes=[];
  let release,settled;
  const held=new Promise(resolve=>{release=resolve;});
  const earlierFinished=new Promise(resolve=>{settled=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET"){writes.push(url.pathname);return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/schedule/catalog")){
      const params=Object.fromEntries(url.searchParams);
      reads.push(params);
      if(params.finish_by==="13:15"){
        await held;
        try{await route.fulfill({json:[]});}
        catch{/* The browser can abort when the cutoff changes. */}
        finally{settled();}
        return;
      }
      return route.fulfill({json:[slot]});
    }
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:slot.business,timezone:slot.timezone}});
    return route.fulfill({status:401,json:{}});
  });
  try{
    await page.goto("/book");
    const discover=page.locator("#discover");
    const business=discover.getByRole("heading",{name:slot.business,exact:true});
    await expect(business).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    const service=discover.getByRole("textbox",{name:"Search by service"});
    const date=discover.getByLabel("Visit date",{exact:true});
    const cutoff=discover.getByLabel("Estimated finish by",{exact:true});
    await service.fill(slot.service);
    await discover.getByRole("button",{name:"Find service"}).press("Enter");
    await date.fill(day);
    await cutoff.fill("13:15");
    await expect.poll(()=>reads.filter(q=>q.finish_by==="13:15")).toHaveLength(1);
    await cutoff.fill("14:00");
    await expect.poll(()=>reads.filter(q=>q.finish_by==="14:00")).toHaveLength(1);
    await expect(business).toBeVisible();
    release();
    await earlierFinished;
    await expect(cutoff).toBeFocused();
    await expect(cutoff).toHaveValue("14:00");
    await expect(date).toHaveValue(day);
    await expect(business).toBeVisible();
    await expect(discover.getByRole("button",{name:"Search this date without finish-by"})).toHaveCount(0);
    await expect(discover.getByRole("alert")).toHaveCount(0);
    expect(reads.filter(q=>q.finish_by).map(q=>[q.visit_day,q.service,q.finish_by])).toEqual([[day,slot.service,"13:15"],[day,slot.service,"14:00"]]);
    await discover.getByRole("button",{name:"Explore availability"}).press("Enter");
    const dialog=page.getByRole("dialog",{name:"Book your visit"});
    await expect(dialog.getByRole("button",{name:/Sample stylist.*Haircut/})).toHaveAttribute("aria-pressed","false");
    await expect(dialog.getByRole("button",{name:"Confirm appointment"})).toHaveCount(0);
    await expect(dialog.getByLabel("Jump to date")).toHaveValue(day);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  }finally{release();await page.unrouteAll({behavior:"wait"});}
});
