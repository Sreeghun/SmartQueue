import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const studio="Synthetic Family Wellness Studio";
const longBranch="Northside Wellness and Preventive Care Building near the Main Public Transit Entrance";
const longService="Comprehensive Consultation and Preventive Treatment Planning Session";
const slot=(id,day,branch,service)=>({
  id,tenant_id:tenant,business:studio,category:"clinic",branch_name:branch,service,service_id:id,
  professional:"Sample Practitioner",specialty:"General",timezone:"UTC",allocation:"appointment",
  available:true,published:true,duration_min:30,buffer_min:0,starts_at:day+"T10:00:00Z",ends_at:day+"T10:30:00Z",
  estimated_start:day+"T10:00:00Z",estimated_finish:day+"T10:30:00Z",upper_finish:day+"T10:30:00Z",
});
const primary=slot("long-service","2026-12-12",longBranch,longService);
const other=slot("other-service","2026-12-12","Short Branch","Routine Review");
const tomorrow=slot("replacement-service","2026-12-13","South Branch","Next-day Review");

async function reachable(locator,width){
  await locator.evaluate(node=>node.scrollIntoView({block:"center"}));
  const box=await locator.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await locator.evaluate(node=>{
    const b=node.getBoundingClientRect(), range=document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].every(r=>r.left>=b.left-1&&r.right<=b.right+1)&&
      node.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
  })).toBe(true);
}

for(const width of [320,390])test(`${width}px long availability choices reflow and require deliberate recovery on a new date`,async({page})=>{
  await page.setViewportSize({width,height:760});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const reads=[], writes=[];
  let release;
  const next=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(), url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      const day=url.searchParams.get("day");
      if(day)reads.push(day);
      if(day==="2026-12-13"){await next;return route.fulfill({json:[tomorrow]});}
      return route.fulfill({json:day?[primary,other]:[primary]});
    }
    return route.fulfill({json:[]});
  });

  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).click();
  await page.getByRole("button",{name:"Explore availability",exact:true}).click();
  const dialog=page.getByRole("dialog");
  const branch=dialog.getByRole("button",{name:longBranch,exact:true});
  const service=dialog.getByRole("button",{name:longService+" · 30 min · Price not listed",exact:true});
  await expect(branch).toBeVisible();
  await page.addStyleTag({content:'[role="dialog"] [role="button"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
  await expect(branch.locator("[dir]").first()).toHaveCSS("font-size","26px");
  await reachable(branch,width);
  await branch.focus();
  await page.keyboard.press("Enter");
  await expect(branch).toHaveAttribute("aria-pressed","true");
  await reachable(service,width);
  await service.focus();
  await page.keyboard.press("Enter");
  await expect(service).toHaveAttribute("aria-pressed","true");
  await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
  await dialog.getByRole("button",{name:new RegExp("Sample Practitioner.*"+longService)}).press("Enter");
  await expect(dialog.getByText("Your reservation",{exact:true})).toBeVisible();

  const nextDate=dialog.getByRole("button",{name:"Next",exact:true});
  await nextDate.focus();
  await page.keyboard.press("Enter");
  try{
    await expect.poll(()=>reads.includes("2026-12-13")).toBe(true);
    await expect(branch).toHaveCount(0);
    await expect(service).toHaveCount(0);
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    await expect(nextDate).toBeFocused();
    expect(writes).toEqual([]);
  }finally{release();}
  const locationWarning=dialog.getByText("Your selected location has no available times on this date. Choose another location or select All locations.",{exact:true});
  const serviceWarning=dialog.getByText("Your selected service has no available times at this location. Choose another location or select Any service.",{exact:true});
  const all=dialog.getByRole("button",{name:"All locations",exact:true});
  const south=dialog.getByRole("button",{name:"South Branch",exact:true});
  const refreshed=dialog.getByRole("button",{name:"Next-day Review · 30 min · Price not listed",exact:true});
  const freshTime=dialog.getByRole("button",{name:/Sample Practitioner · Next-day Review · South Branch/});
  const reservation=dialog.getByText("Your reservation",{exact:true});
  await expect(locationWarning).toHaveAttribute("aria-live","polite");
  await expect(all).toHaveAttribute("aria-pressed","false");
  await expect(south).toHaveAttribute("aria-pressed","false");
  await expect(refreshed).toHaveCount(0);
  await expect(freshTime).toHaveCount(0);
  await expect(reservation).toHaveCount(0);

  await all.press("Enter");
  await expect(locationWarning).toHaveCount(0);
  await expect(serviceWarning).toBeVisible();
  await expect(refreshed).toHaveAttribute("aria-pressed","false");
  await reachable(refreshed,width);
  await expect(freshTime).toHaveCount(0);
  await expect(reservation).toHaveCount(0);

  await refreshed.press("Enter");
  await expect(refreshed).toHaveAttribute("aria-pressed","true");
  await expect(serviceWarning).toHaveCount(0);
  await expect(freshTime).toHaveAttribute("aria-pressed","false");
  await expect(reservation).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(reads).toEqual(["2026-12-12","2026-12-13"]);
  expect(writes).toEqual([]);
});

for(const width of [320,390])test(`${width}px withdrawing a focused appointment time returns the keyboard to time choices`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[],days=[];
  let withdrawn=false;
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    const day=url.searchParams.get("day");
    if(day)days.push(day);
    return route.fulfill({json:day?(withdrawn?[other]:[primary,other]):[primary]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const dialog=page.getByRole("dialog");
  const choice=dialog.getByRole("button",{name:new RegExp("Sample Practitioner.*"+longService)});
  const remaining=dialog.getByRole("button",{name:/Sample Practitioner · Routine Review · Short Branch/});
  const heading=dialog.getByRole("heading",{name:"03 / Choose your time",exact:true});
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await choice.press("Enter");
  await expect(choice).toBeFocused();
  await expect(dialog.getByText("Your reservation",{exact:true})).toBeVisible();
  withdrawn=true;
  await page.clock.fastForward(15_500);
  await expect(choice).toHaveCount(0);
  await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
  await expect(dialog.getByText("Your selected time is no longer available. Select a new time to continue.",{exact:true})).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(heading).toHaveCSS("font-size","26px");
  await page.keyboard.press("Tab");
  await expect(remaining).toBeFocused();
  await expect(remaining).toHaveAttribute("aria-pressed","false");
  expect(days).toEqual(["2026-12-12","2026-12-12"]);
  expect(writes).toEqual([]);
});
