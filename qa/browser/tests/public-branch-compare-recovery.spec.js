import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const name="Central & East";
const otherName="South";
const profile={id,name:"Sample directory studio",category:"salon",description:"Synthetic profile",locality:"",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const reference=branch=>Buffer.from(branch).toString("hex");
const path=`/business/${id}`;
const central="2026-12-10T19:30:00Z",businessDay="2026-12-11";
const other="2026-12-10T16:00:00Z";
const row=(branch,idValue,start,professional)=>{
  const end=new Date(Date.parse(start)+1800000).toISOString();
  return {id:idValue,tenant_id:id,business:profile.name,category:profile.category,timezone:profile.timezone,
    branch_name:branch,professional,service:"Synthetic consultation",specialty:"Styling",available:true,published:true,
    allocation:"appointment",duration_min:30,buffer_min:0,starts_at:start,ends_at:end,estimated_start:start,
    estimated_finish:end,upper_finish:end};
};

async function setup(page,{publishedDayFails=false}={}){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const reads=[],writes=[];
  const entries=[{name,timezone:"America/Los_Angeles",next_appointment:central},
    {name:otherName,timezone:profile.timezone,next_appointment:other}];
  let centralListed=true,seenPublishedDate=0;
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),pathname=url.pathname;
    if(req.method()!=="GET")writes.push(pathname);
    if(pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    expect(req.headers()["x-winterfell-session"]).toBeUndefined();
    if(pathname.endsWith("/profile"))return route.fulfill({json:profile});
    if(pathname.endsWith("/branches")){
      const branch=url.searchParams.get("name");
      return route.fulfill({json:entries.filter(e=>(centralListed||e.name!==name)&&(!branch||branch===e.name))});
    }
    if(pathname.endsWith("/schedule/catalog")){
      const params=Object.fromEntries(url.searchParams);
      reads.push(params);
      if(params.day&&params.limit!=="20")return route.fulfill({json:[row(name,"central",central,"Central stylist")]});
      if(params.day&&publishedDayFails&&++seenPublishedDate===1)return route.fulfill({status:503,json:{}});
      return route.fulfill({json:params.day?[
        row(name,"central",central,"Central stylist"),
        row(otherName,"same-day-south",central,"Same-day South stylist"),
        row(name,"other-day-central",other,"Wrong-day Central stylist"),
        {...row(name,"not-published",central,"Unpublished Central stylist"),published:false},
      ]:[row(otherName,"south",other,"South stylist")]});
    }
    return route.fulfill({status:404,json:{}});
  });
  return {reads,writes,archiveCentral(){centralListed=false;}};
}

test.use({reducedMotion:"reduce"});

test("320px branch comparison preserves the verified branch and business-local date when preview misses it",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  const {reads,writes}=await setup(page);
  await page.goto(path);
  const directory=page.getByRole("navigation",{name:"Public business branches"});
  await expect(directory.getByRole("link",{name:otherName})).toBeVisible();
  await directory.getByRole("link",{name}).click();
  await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
  await page.addStyleTag({content:"html{font-size:150% !important}"});
  const published=page.locator("[data-preview-focus]").filter({hasText:"More times at this branch"}).last();
  await expect(published.getByText("Central stylist",{exact:true})).toBeVisible();
  for(const hidden of ["Same-day South stylist","Wrong-day Central stylist","Unpublished Central stylist"])
    await expect(published.getByText(hidden,{exact:true})).toHaveCount(0);
  await expect(page.getByText("South stylist",{exact:true})).toHaveCount(0);
  const link=page.getByRole("link",{name:"Go to appointment booking"});
  const query=new URLSearchParams({business:id,day:businessDay,branch:name}).toString();
  await expect(link).toHaveAttribute("href","/book?"+query+"#discover");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await link.focus();
  await link.locator("..").screenshot({path:info.outputPath("winterfell-branch-context-recovery.png"),
    animations:"disabled",style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});
  await page.keyboard.press("Enter");
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Jump to date")).toHaveValue(businessDay);
  await expect(sheet.getByRole("button",{name:/Central stylist · Synthetic consultation/})).toHaveAttribute("aria-pressed","false");
  await expect(sheet.getByText("South stylist",{exact:true})).toHaveCount(0);
  expect(reads.filter(params=>params.day).every(params=>params.tenant_id===id&&params.day===businessDay)).toBe(true);
  expect(writes).toEqual([]);
});

test("390px archived or expired branch projection offers no scoped booking link",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {archiveCentral}=await setup(page);
  await page.goto(path+"/branches/"+reference(name));
  await expect(page.getByRole("link",{name:"Go to appointment booking"})).toHaveAttribute("href",/day=/);
  await page.clock.fastForward(61_000);
  await expect(page.getByText("Branch availability preview expired.")).toBeVisible();
  await expect(page.getByRole("link",{name:"Go to appointment booking"})).toHaveCount(0);
  archiveCentral();
  await page.getByRole("button",{name:"Refresh branch",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Branch not currently listed"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Go to appointment booking"})).toHaveCount(0);
});


for(const width of [390,1280])test(`published-date retry keeps the branch scope at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  const {reads,writes}=await setup(page,{publishedDayFails:true});
  await page.goto(path+"/branches/"+reference(name));
  await page.addStyleTag({content:`html{font-size:${width===390?175:150}% !important}`});
  const retry=page.getByRole("button",{name:"Retry published date"});
  await expect(retry).toBeVisible();
  await retry.press("Enter");
  const recovered=page.locator("[data-preview-focus]").filter({hasText:"More times at this branch"}).last();
  await expect(recovered.getByText("Central stylist",{exact:true})).toBeVisible();
  await expect(recovered).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(reads.filter(params=>params.day)).toEqual(Array.from({length:2},()=>({tenant_id:id,day:businessDay,limit:"20"})));
  expect(writes).toEqual([]);
  if(width===390)await recovered.screenshot({path:info.outputPath("branch-published-date.png"),animations:"disabled",
    style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});
});
