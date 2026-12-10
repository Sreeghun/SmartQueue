import {expect,test} from "@playwright/test";

const title="Synthetic Studio for Accessible Consultation and Everyday Care";
const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"synthetic-slot",tenant_id:"synthetic-studio",business:title,category:"salon",timezone:"Asia/Kolkata",
  professional:"Sample stylist",service:"Long consultation and follow-up appointment",service_id:"synthetic-service",
  branch_name:"North and Central Care Branch",specialty:"Hair",starts_at:start,ends_at:end,duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true,estimated_start:start,estimated_finish:end,upper_finish:end};

async function setup(page){
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),target=new URL(req.url()).pathname;
    if(req.method()!=="GET")writes.push(target);
    if(target.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(target.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{code:"NO_SESSION"}});
    if(target.endsWith("/profile"))return route.fulfill({json:{id:slot.tenant_id,name:title,description:"Synthetic booking with a long label.",timezone:slot.timezone,locality:"Sample area",rating:null,rating_count:0}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book");
  const opener=page.getByRole("button",{name:"Explore availability",exact:true});
  await opener.click();
  const dialog=page.getByRole("dialog",{name:"Book your visit"});
  await expect(dialog.getByRole("heading",{name:title,exact:true})).toBeVisible();
  return {opener,dialog,writes};
}
async function hitPoint(locator){
  return locator.evaluate(element=>{
    const r=element.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;
    const hit=document.elementFromPoint(x,y);
    return r.width>=44&&r.height>=44&&x>=0&&x<innerWidth&&y>=0&&y<innerHeight&&!!hit&&element.contains(hit);
  });
}

test.use({reducedMotion:"reduce"});

for(const [width,height,largeText] of [[320,710,true],[390,844,false],[768,720,true],[1280,820,false]]){
  test(`${width}px booking exit stays reachable from time review`,async({page},info)=>{
    await page.setViewportSize({width,height});
    const {opener,dialog,writes}=await setup(page);
    if(largeText)await page.addStyleTag({content:"html{font-size:125%}"});
    const close=dialog.getByRole("button",{name:"Close booking",exact:true});
    const time=dialog.getByRole("button",{name:/Sample stylist.*Long consultation/});
    await expect(time).toBeVisible();
    await time.scrollIntoViewIfNeeded();
    expect(await hitPoint(close)).toBe(true);
    await time.focus();
    await page.keyboard.press("Enter");
    const review=dialog.getByRole("complementary",{name:"Appointment summary"});
    await expect(review.getByRole("heading",{name:slot.service,exact:true})).toBeVisible();
    if(width<=760){
      const jump=dialog.getByRole("button",{name:"Review selected appointment",exact:true});
      await jump.focus();
      await page.keyboard.press("Enter");
      await expect(review).toBeFocused();
      expect(await page.evaluate(()=>location.hash)).toBe("");
    }else await review.getByRole("heading",{name:slot.service,exact:true}).scrollIntoViewIfNeeded();
    expect(await hitPoint(close)).toBe(true);
    const bounds=await review.evaluate(element=>{
      const header=element.closest("dialog").querySelector(".wf-booking-toolbar").getBoundingClientRect();
      const panel=element.getBoundingClientRect();
      return {toolbarBottom:header.bottom,panelTop:panel.top};
    });
    expect(bounds.panelTop).toBeGreaterThanOrEqual(bounds.toolbarBottom-1);
    expect(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    expect(await dialog.locator(".wf-booking-body").evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===320)await page.screenshot({path:info.outputPath("winterfell-booking-review-close.png"),animations:"disabled",style:"nextjs-portal{display:none}"});
    await close.click({position:{x:22,y:22}});
    await expect(dialog).not.toBeVisible();
    await expect(opener).toBeFocused();
    expect(writes).toEqual([]);
  });
}
