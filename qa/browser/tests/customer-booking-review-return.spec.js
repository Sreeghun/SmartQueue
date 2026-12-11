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

for(const [width,height] of [[320,710],[390,760],[1280,820]]){
  test(`${width}px booking review returns to the chosen time without changing the draft`,async({page},info)=>{
    await page.setViewportSize({width,height});
    const {dialog,writes}=await setup(page);
    await page.addStyleTag({content:"html{font-size:150%}"});
    const close=dialog.getByRole("button",{name:"Close booking",exact:true});
    const time=dialog.getByRole("button",{name:/Sample stylist.*Long consultation/});
    await time.focus();
    await page.keyboard.press("Enter");
    const review=dialog.getByRole("complementary",{name:"Appointment summary"});
    if(width<760)await dialog.getByRole("button",{name:"Review selected appointment",exact:true}).press("Enter");
    await expect(time).toHaveAttribute("aria-pressed","true");
    await review.getByRole("button",{name:"+60 min",exact:true}).click();
    const deadline=review.getByLabel(/Optional finish-by deadline/);
    const reviewedDeadline=await deadline.inputValue();
    expect(reviewedDeadline).not.toEqual("");
    const url=page.url();
    const back=review.getByRole("button",{name:"Back to time choices",exact:true});
    await back.scrollIntoViewIfNeeded();
    expect(await hitPoint(back)).toBe(true);
    if(width===390)await back.screenshot({path:info.outputPath("synthetic-time-choice-return.png"),animations:"disabled"});
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(time).toBeFocused();
    await expect(time).toHaveAttribute("aria-pressed","true");
    await expect(deadline).toHaveValue(reviewedDeadline);
    expect(await hitPoint(time)).toBe(true);
    expect(await hitPoint(close)).toBe(true);
    expect(await dialog.locator(".wf-booking-body").evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
    if(width===390){
      // Exercise the safe handoff when the old control is disabled before the
      // reviewer can return; this is a browser condition, not a new selection.
      await time.evaluate(button=>{button.disabled=true;});
      await back.press("Enter");
      await expect(dialog.getByRole("heading",{name:"Choose an available time"})).toBeFocused();
      await expect(deadline).toHaveValue(reviewedDeadline);
    }
    expect(page.url()).toBe(url);
    expect(writes).toEqual([]);
  });
}
