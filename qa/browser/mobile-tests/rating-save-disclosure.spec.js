import {expect,test} from "@playwright/test";

const date="2026-12-09",start=date+"T10:00:00Z",end=date+"T10:30:00Z";
const booking={id:"fixture-completed",token_number:42,status:"completed",version:1,source:"self",risk:"none",deadline:null,ahead:null,
  slot:{id:"slot",tenant_id:"sample-studio",service_id:"sample-service",business:"Synthetic Studio",service:"Sample completed visit",
    professional:"Sample stylist",timezone:"UTC",allocation:"appointment",category:"salon",specialty:"Styling",
    available:true,published:true,duration_min:30,buffer_min:0,starts_at:start,ends_at:end,
    estimated_start:start,estimated_finish:end,upper_finish:end}};
const incomplete={...booking,id:"fixture-upcoming",token_number:43,status:"confirmed",slot:{...booking.slot,service:"Sample incomplete visit"}};
const session={access_token:"fixture-rating-session",user_id:"fixture-customer",expires_at:"2026-12-11T10:00:00Z"};
const ratingPath="/api/v1/account/ratings/"+booking.id;

async function setup(page,read,save){
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"sample-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[booking,incomplete]});
    if(path===ratingPath){
      const authorization=req.headers().authorization;
      expect(authorization).toBe("Bearer "+session.access_token);
      if(req.method()==="GET"){
        reads.push(authorization);
        return route.fulfill(await read(reads.length));
      }
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await save(writes.length));
    }
    if(path.startsWith("/api/v1/account/ratings/"))throw new Error("Non-completed visit asked to load a rating");
    if(path.includes("/schedule/")||path.endsWith("/account/favorites"))return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token"}).click();
  await page.getByRole("button",{name:/Show past appointments/}).click();
  await expect(page.getByText(booking.slot.service,{exact:true})).toBeVisible();
  return {reads,writes};
}


for(const width of [320,390])test(`a pending visit rating stays visible at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  let finish;
  const response=new Promise(resolve=>{finish=resolve;});
  const fixture=await setup(page,()=>({json:{stars:2}}),()=>response);
  await page.addStyleTag({content:"html{zoom:1.25}"});
  await page.getByRole("button",{name:"Rate completed visit",exact:true}).press("Enter");
  await page.getByRole("button",{name:"4 out of 5 stars",exact:true}).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Selected rating: 4 out of 5 stars",{exact:true})).toBeVisible();
  const collapse=page.getByRole("button",{name:"Hide visit rating",exact:true});
  try{
    await page.getByRole("button",{name:"Save rating",exact:true}).focus();
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.writes.length).toBe(1);
    await expect(collapse).toBeDisabled();
    await collapse.press("Enter");
    await expect(collapse).toHaveAttribute("aria-expanded","true");
    await expect(page.getByRole("button",{name:"Saving rating…",exact:true})).toBeVisible();
    await expect.poll(()=>fixture.writes.length).toBe(1);
    expect((await collapse.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    if(width===320){
      finish({json:{stars:4}});
      await expect(page.getByText("Verified rating saved.",{exact:true})).toBeVisible();
    }else{
      finish({status:503,json:{}});
      await expect(page.getByRole("alert").filter({hasText:"Rating change not confirmed."})).toBeVisible();
      await expect(page.getByRole("button",{name:"Check rating again",exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Save rating",exact:true})).toHaveCount(0);
    }
    await expect(collapse).toBeEnabled();
    await collapse.press("Enter");
    await expect(page.getByText("Verified rating saved.",{exact:true})).toHaveCount(0);
    expect(fixture.writes).toEqual([{method:"POST",body:{stars:4}}]);
    expect(fixture.reads).toHaveLength(1);
  }finally{finish({json:{stars:4}});await page.unrouteAll({behavior:"wait"});}
});
