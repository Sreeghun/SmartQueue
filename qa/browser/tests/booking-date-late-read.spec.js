import { expect, test } from "@playwright/test";

const date = "2026-12-12";
const emptyDate = "2026-12-13";
const start = date + "T10:00:00Z";
const end = date + "T10:30:00Z";
const slot = { id: "sample-slot", tenant_id: "sample-studio", business: "Sample Studio", category: "salon",
  professional: "Sample stylist", specialty: "Styling", service: "Sample consultation", service_id: "sample-service",
  timezone: "Asia/Kolkata", starts_at: start, ends_at: end, estimated_start: start, estimated_finish: end,
  upper_finish: end, duration_min: 30, buffer_min: 0, allocation: "appointment", available: true, published: true };
const session = { session_id: "sample-waitlist-session", user_id: "sample-customer",
  expires_at: "2026-12-14T10:00:00Z", can_use_operations: false, can_use_queue: false };

test.use({reducedMotion:"reduce"});
for(const [width,zoom] of [[320,200],[390,175]])test(`new booking day stays verified after a delayed old day returns at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const nextDate="2026-12-14";
  const at=(day,professional)=>({...slot,id:day,professional,starts_at:day+"T10:00:00Z",
    ends_at:day+"T10:30:00Z",estimated_start:day+"T10:00:00Z",estimated_finish:day+"T10:30:00Z",upper_finish:day+"T10:30:00Z"});
  const reads=[],writes=[];
  let release,settled;
  const held=new Promise(resolve=>{release=resolve;});
  const oldFinished=new Promise(resolve=>{settled=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/catalog")){
      const day=url.searchParams.get("day");
      if(day)reads.push([url.searchParams.get("tenant_id"),day]);
      if(day===emptyDate){
        await held;
        try{await route.fulfill({json:[at(emptyDate,"Old day stylist")]});}
        catch{/* Changing the day aborts the old request. */}
        finally{settled();}
        return;
      }
      if(day===nextDate)return route.fulfill({json:[at(nextDate,"New day stylist")]});
      return route.fulfill({json:[slot]});
    }
    if(path.includes("/account/favorites/"))return route.fulfill({json:{saved:false}});
    if(path.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:slot.business,timezone:slot.timezone}});
    if(path.includes("waitlist")||path.endsWith("/account/dependents"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/book");
    await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
    const sheet=page.getByRole("dialog",{name:"Book your visit"});
    await expect(sheet.getByRole("button",{name:/Sample stylist.*Sample consultation/})).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    await sheet.getByRole("button",{name:/Sunday, 13 December 2026/}).press("Enter");
    await expect.poll(()=>reads.filter(([,d])=>d===emptyDate)).toEqual([[slot.tenant_id,emptyDate]]);
    const monday=sheet.getByRole("button",{name:/Monday, 14 December 2026/});
    await monday.press("Enter");
    const replacement=sheet.getByRole("button",{name:/New day stylist.*Sample consultation/});
    await expect(replacement).toHaveAttribute("aria-pressed","false");
    await expect(monday).toBeFocused();
    release();
    await oldFinished;
    await expect(replacement).toHaveAttribute("aria-pressed","false");
    await expect(monday).toBeFocused();
    await expect(sheet.getByLabel("Jump to date")).toHaveValue(nextDate);
    await expect(sheet.getByText("Old day stylist",{exact:false})).toHaveCount(0);
    await expect(sheet.getByRole("button",{name:"Confirm appointment"})).toHaveCount(0);
    expect(reads.filter(([,d])=>d===emptyDate||d===nextDate)).toEqual([[slot.tenant_id,emptyDate],[slot.tenant_id,nextDate]]);
    expect(await sheet.locator(".wf-booking-body").evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
  }finally{release();await page.unrouteAll({behavior:"wait"});}
});
