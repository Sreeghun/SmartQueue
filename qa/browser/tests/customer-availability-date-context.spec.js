import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"synthetic-slot",tenant_id:"synthetic-studio",business:"Sample hair studio",category:"salon",timezone:"Asia/Kolkata",
  professional:"Sample stylist",service:"Consultation",service_id:"synthetic-service",
  branch_name:"Main Branch",specialty:"Hair",starts_at:start,ends_at:end,duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true,estimated_start:start,estimated_finish:end,upper_finish:end};

test.use({reducedMotion:"reduce"});

for(const width of [320,390,1280]){
  test(`${width}px changing calendar month keeps the availability date explicit until a date is chosen`,async({page},info)=>{
    await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
    await page.setViewportSize({width,height:820});
    const reads=[],writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog")){
        reads.push(url.search);
        return route.fulfill({json:url.search.includes("2027-01-03")?[]:[slot]});
      }
      if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{code:"NO_SESSION"}});
      if(url.pathname.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:slot.business,timezone:slot.timezone}});
      return route.fulfill({json:[]});
    });
    await page.goto("/book");
    if(width<=390)await page.addStyleTag({content:"html{font-size:125%}"});
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Book your visit"});
    const oldSlot=dialog.getByRole("button",{name:/Sample stylist.*Consultation/});
    await expect(oldSlot).toBeVisible();
    await oldSlot.click();
    await expect(dialog.getByRole("complementary",{name:"Appointment summary"}).getByRole("heading",{name:"Consultation"})).toBeVisible();
    await expect(dialog.getByRole("heading",{name:/Availability for Saturday, 12 December 2026/})).toBeVisible();
    const oldReads=reads.length;
    const next=dialog.getByRole("button",{name:"Next month"});
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(next).toBeFocused();
    await expect(dialog.getByText("January 2027",{exact:true})).toBeVisible();
    await expect(dialog.getByText("Choose a date in this month to update the times shown below.")).toBeVisible();
    await expect(dialog.getByRole("heading",{name:/Availability for Saturday, 12 December 2026/})).toBeVisible();
    expect(reads).toHaveLength(oldReads);
    expect(await dialog.locator(".wf-booking-body").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    if(width===390){
      await dialog.getByRole("heading",{name:/Availability for Saturday/}).scrollIntoViewIfNeeded();
      await page.screenshot({path:info.outputPath("winterfell-calendar-availability-date-phone.png"),animations:"disabled"});
    }
    const newDate=dialog.getByRole("button",{name:/Sunday, 3 January 2027/});
    await newDate.click();
    await expect(newDate).toHaveAttribute("aria-pressed","true");
    await expect(dialog.getByRole("heading",{name:/Availability for Sunday, 3 January 2027/})).toBeVisible();
    await expect.poll(()=>reads.some(query=>query.includes("2027-01-03"))).toBe(true);
    await expect(oldSlot).toHaveCount(0);
    await expect(dialog.getByRole("heading",{name:"Your visit, at a glance"})).toBeVisible();
    expect(writes).toEqual([]);
  });
}
