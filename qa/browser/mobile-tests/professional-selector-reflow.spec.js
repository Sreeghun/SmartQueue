import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professionalId="3aabe850-998d-43e6-9480-1c108e3970e2";
const otherProfessional="c0115a32-2908-4f98-9fe1-1dc61638d7ad";
const day="2026-12-12";
function slot(id,service,branch,hour,professional="Morgan",professional_id=professionalId){
  const start=day+"T"+hour+":00:00Z",end=day+"T"+hour+":30:00Z";
  return {id,tenant_id:tenant,professional_id,business:"Synthetic Wellness Studio",category:"salon",
    service,professional,specialty:"Consultations",timezone:"Asia/Kolkata",branch_name:branch,
    allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
    starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};
}
const rows=[
  slot("first","Consultation","North Branch","08","Morgan",professionalId),
  slot("second","Consultation","North Branch","10","Riley Alexandra Long Professional Name",otherProfessional),
];
for(const width of [320,390]) test(`professional choice wraps and filters without booking at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:790});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request();
    if(req.method()!=="GET") writes.push(req.url());
    return req.url().includes("/schedule/catalog")?route.fulfill({json:rows}):route.fulfill({status:404,json:{}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).click();
  await page.getByRole("button",{name:"Explore availability",exact:true}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const dialog=page.getByRole("dialog");
  const any=dialog.getByRole("button",{name:"Any available",exact:true});
  const first=dialog.getByRole("button",{name:/Morgan Consultations/});
  const second=dialog.getByRole("button",{name:/Riley Alexandra Long Professional Name Consultations/});
  for(const control of [any,first,second]){
    await control.scrollIntoViewIfNeeded();
    const box=await control.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  }
  const firstBox=await first.boundingBox(), secondBox=await second.boundingBox();
  expect(secondBox.y).toBeGreaterThanOrEqual(firstBox.y+firstBox.height);
  await first.focus();
  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(second).toHaveAttribute("aria-pressed","true");
  await expect(dialog.getByRole("button",{name:/Morgan · Consultation · North Branch/})).toHaveCount(0);
  await expect(dialog.getByRole("button",{name:/Riley Alexandra Long Professional Name · Consultation · North Branch/}))
    .toHaveAttribute("aria-pressed","false");
  await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
  expect(writes).toEqual([]);
  if(width===390) await first.locator("..").screenshot({path:info.outputPath("synthetic-professional-choice.png"),animations:"disabled"});
});
