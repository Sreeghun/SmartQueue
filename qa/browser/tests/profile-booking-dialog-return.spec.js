import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const name="Synthetic Profile Studio";
const profile={id:business,name,category:"salon",description:"Synthetic profile",locality:"Fixture locality",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const start="2030-01-08T10:00:00Z",finish="2030-01-08T10:30:00Z",day="2030-01-08";
const slot={id:"sample-slot",tenant_id:business,business:name,category:"salon",timezone:profile.timezone,
  service_id:"sample-service",service:"Sample consultation",professional:"Sample stylist",specialty:"Styling",
  starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

for(const [width,zoom,closeAction] of [[320,200,"Escape"],[390,175,"Close"]]){
  test(`profile booking closes to the Discover heading at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
    const reads=[],writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
      if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
      if(url.pathname.endsWith("/profile"))return route.fulfill({json:profile});
      if(url.pathname.endsWith("/schedule/catalog")){
        if(url.searchParams.has("day")){
          expect(req.headers()["x-winterfell-session"]).toBeUndefined();
          reads.push([url.searchParams.get("tenant_id"),url.searchParams.get("day")]);
        }
        return route.fulfill({json:[slot]});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("/business/"+business);
    const link=page.getByRole("link",{name:"Go to appointment booking",exact:true});
    await expect(link).toHaveAttribute("href","/book?"+new URLSearchParams({business,day})+"#discover");
    await link.press("Enter");
    const modal=page.getByRole("dialog",{name:"Book your visit"});
    await expect(modal).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
    await expect(modal.getByLabel("Jump to date")).toHaveValue(day);
    await expect(modal.getByRole("button",{name:/Sample stylist.*Sample consultation/})).toHaveAttribute("aria-pressed","false");
    const close=modal.getByRole("button",{name:"Close booking"});
    await expect(close).toBeFocused();
    if(closeAction==="Escape")await page.keyboard.press("Escape");
    else await page.keyboard.press("Enter");
    await expect(modal).toBeHidden();
    const heading=page.getByRole("heading",{name:"Find your next appointment",exact:true});
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(page.locator("#discover").getByRole("button",{name:"Refresh",exact:true})).toBeFocused();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(([id,date])=>id===business&&date===day)).toBe(true);
    expect(writes).toEqual([]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  });
}
