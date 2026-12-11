import {expect,test} from "@playwright/test";

const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"synthetic-slot",tenant_id:"synthetic-studio",business:"Sample hair studio",category:"salon",timezone:"Asia/Kolkata",
  professional:"Sample stylist",service:"Consultation",service_id:"synthetic-service",
  branch_name:"Main Branch",specialty:"Hair",starts_at:start,ends_at:end,duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true,estimated_start:start,estimated_finish:end,upper_finish:end};

test.use({reducedMotion:"reduce"});

for(const [width,zoom] of [[320,175],[390,175],[1280,125]]){
  test(`${width}px empty visit date offers a keyboard route back to the calendar without choosing or booking`,async({page},info)=>{
    await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
    await page.setViewportSize({width,height:844});
    const reads=[],writes=[];
    let temporarilyEmpty=false;
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET"){writes.push(url.pathname);return route.fulfill({status:405,json:{}});}
      if(url.pathname.endsWith("/schedule/catalog")){
        reads.push(url.search);
        const unavailableDay="2026-12-13";
        return route.fulfill({json:url.search.includes(unavailableDay)?[{...slot,available:false,
          starts_at:start.replace("2026-12-12",unavailableDay),estimated_start:start.replace("2026-12-12",unavailableDay),
          ends_at:end.replace("2026-12-12",unavailableDay),estimated_finish:end.replace("2026-12-12",unavailableDay),
          upper_finish:end.replace("2026-12-12",unavailableDay)}]:temporarilyEmpty?[{...slot,available:false}]:[slot]});
      }
      if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{code:"NO_SESSION"}});
      if(url.pathname.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:slot.business,timezone:slot.timezone}});
      return route.fulfill({json:[]});
    });
    await page.goto("/book");
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Book your visit"});
    const oldSlot=dialog.getByRole("button",{name:/Sample stylist.*Consultation/});
    await expect(oldSlot).toBeVisible();
    await oldSlot.press("Enter");
    await expect(oldSlot).toHaveAttribute("aria-pressed","true");
    const emptyDay=dialog.getByRole("button",{name:/Sunday, 13 December 2026/});
    await emptyDay.press("Enter");
    await expect(dialog.getByRole("status").filter({hasText:"No appointments are available to book on this date."})).toBeVisible();
    await expect(dialog.getByRole("heading",{name:"Choose your service"})).toHaveCount(0);
    await expect(dialog.getByRole("heading",{name:"Your visit, at a glance"})).toBeVisible();
    const otherDay=dialog.getByRole("button",{name:"Choose another date"});
    await otherDay.focus();
    expect(await dialog.locator(".wf-booking-body").evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    const bounds=await otherDay.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const shell=el.closest(".wf-booking-body");
      const frame=shell.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {height:r.height,overflowLeft:frame.left-r.left,overflowRight:r.right-(frame.left+shell.clientWidth),
        hit:el.contains(hit),target:hit?.className};
    });
    expect(bounds,JSON.stringify(bounds)).toMatchObject({hit:true});
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    expect(bounds.overflowLeft).toBeLessThanOrEqual(0.5);
    expect(bounds.overflowRight).toBeLessThanOrEqual(0.5);
    if(width===390)await page.screenshot({path:info.outputPath("synthetic-empty-visit-date-phone.png"),animations:"disabled"});
    const priorReads=reads.length;
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("heading",{name:"Choose a visit date"})).toBeFocused();
    await expect(emptyDay).toHaveAttribute("aria-pressed","true");
    expect(reads.length).toBe(priorReads);
    await dialog.getByRole("button",{name:/Saturday, 12 December 2026/}).press("Enter");
    await expect(oldSlot).toHaveAttribute("aria-pressed","false");
    if(width===1280){
      const service=dialog.getByRole("button",{name:"Consultation 30 min",exact:true});
      await service.press("Enter");
      await expect(service).toHaveAttribute("aria-pressed","true");
      await oldSlot.press("Enter");
      await expect(oldSlot).toHaveAttribute("aria-pressed","true");
      temporarilyEmpty=true;
      await page.clock.fastForward(15_100);
      await expect(otherDay).toBeVisible();
      temporarilyEmpty=false;
      await page.clock.fastForward(15_100);
      await expect(service).toHaveAttribute("aria-pressed","true");
      await expect(oldSlot).toHaveAttribute("aria-pressed","false");
    }

    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
