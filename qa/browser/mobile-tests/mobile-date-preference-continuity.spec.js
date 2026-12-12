import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff", first="2026-12-12", second="2026-12-13", third="2026-12-14";
function slot(day,id,branch,professional,service,time){
  const start=`${day}T${time}:00:00Z`,end=`${day}T${time}:30:00Z`;
  return {id,tenant_id:tenant,professional_id:professional.replaceAll(" ","-"),service_id:service,business:"Synthetic Studio",category:"salon",
    service,professional,specialty:"Synthetic",branch_name:branch,timezone:"UTC",allocation:"appointment",available:true,published:true,
    duration_min:30,buffer_min:0,starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};
}
const north=slot(first,"north-one","North Branch","Preferred clinician","Consultation","10");
const south=slot(first,"south-one","South Branch","Another clinician","Consultation","11");
const laterNorth=slot(second,"north-two","North Branch","Alternate clinician","Consultation","10");
const extra=slot(second,"north-extra","North Branch","Another provider","Screening","11");
const laterSouth=slot(second,"south-two","South Branch","Preferred clinician","Consultation","09");
const southOnly=slot(third,"south-three","South Branch","Another clinician","Consultation","09");

test.use({reducedMotion:"reduce"});
for(const width of [320,390])test(`Mobile date changes preserve explicit visit choices without restoring a slot at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:810});
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),day=url.searchParams.get("day");
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    if(day)reads.push(day);
    return route.fulfill({json:day===first?[north,south]:day===second?[laterNorth,extra,laterSouth]:day===third?[southOnly]:[north]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
  const sheet=page.getByRole("dialog");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:25px!important;line-height:1.35!important}'});
  const branch=sheet.getByRole("button",{name:"North Branch",exact:true});
  const service=sheet.getByRole("button",{name:/^Consultation · 30 min/});
  const next=sheet.getByRole("button",{name:"Next",exact:true});
  await branch.press("Enter");
  await service.press("Enter");
  await sheet.getByText("Preferred clinician",{exact:true}).click();
  await sheet.getByRole("button",{name:/Preferred clinician · Consultation · North Branch/}).press("Enter");
  await expect(sheet.getByText("Your reservation",{exact:true})).toBeVisible();
  await next.press("Enter");
  await expect(sheet.getByText(second,{exact:true})).toBeVisible();
  await expect(next).toBeFocused();
  await expect(branch).toHaveAttribute("aria-pressed","true");
  await expect(service).toHaveAttribute("aria-pressed","true");
  await expect(sheet.getByText(/Your selected professional has no matching times/)).toBeVisible();
  await expect(sheet.getByRole("button",{name:/Preferred clinician · Consultation · South Branch/})).toHaveCount(0);
  await expect(sheet.getByRole("button",{name:/Alternate clinician · Consultation · North Branch/})).toHaveCount(0);
  await expect(sheet.getByText("Your reservation",{exact:true})).toHaveCount(0);
  const anyone=sheet.getByRole("button",{name:"Any available",exact:true});
  await anyone.focus();
  const box=await anyone.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("button",{name:/Alternate clinician · Consultation · North Branch/})).toBeVisible();
  await expect(sheet.getByRole("button",{name:/Another provider · Screening/})).toHaveCount(0);
  await expect(sheet.getByText("Your reservation",{exact:true})).toHaveCount(0);
  await next.press("Enter");
  await expect(sheet.getByText(third,{exact:true})).toBeVisible();
  await expect(sheet.getByText(/Your selected location has no available times on this date/)).toBeVisible();
  await expect(sheet.getByText(/Your selected service has no available times/)).toHaveCount(0);
  await expect(sheet.getByRole("button",{name:/Another clinician · Consultation · South Branch/})).toHaveCount(0);
  await sheet.getByRole("button",{name:"All locations",exact:true}).press("Enter");
  await expect(service).toHaveAttribute("aria-pressed","true");
  await expect(sheet.getByRole("button",{name:/Another clinician · Consultation · South Branch/})).toBeVisible();
  await expect(sheet.getByText("Your reservation",{exact:true})).toHaveCount(0);
  expect(reads).toEqual([first,second,third]);
  expect(writes).toEqual([]);
});
