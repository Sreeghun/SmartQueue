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
  slot("north","Consultation","North Branch","08"),
  slot("south","Consultation","South Branch","10"),
  slot("south-other","Consultation","South Branch","11","Riley",otherProfessional),
  slot("south-extra","Follow-up","South Branch","12"),
  slot("west","Follow-up","West Branch","12"),
];

test.use({hasTouch:true,reducedMotion:"reduce"});
for(const width of [320,390]){
  test(`${width}px changing branch preserves service and professional without reselecting a time`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request();
      if(req.method()!=="GET")writes.push(req.url());
      return req.url().includes("/schedule/catalog")?route.fulfill({json:rows}):route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const dialog=page.getByRole("dialog");
    const branch=name=>dialog.getByRole("button",{name,exact:true});
    const service=dialog.getByRole("button",{name:/^Consultation · 30 min/});
    const reservation=dialog.getByText("Your reservation",{exact:true});
    await branch("North Branch").click();
    await service.click();
    await dialog.getByText("Morgan",{exact:true}).click();
    await dialog.getByRole("button",{name:/Morgan · Consultation · North Branch/}).click();
    await expect(reservation).toBeVisible();

    const south=branch("South Branch");
    if(width===320){
      await south.focus();
      await page.keyboard.press("Enter");
      await expect(south).toBeFocused();
    }else await south.tap();

    await expect(service).toHaveAttribute("aria-pressed","true");
    await expect(dialog.getByRole("button",{name:/Morgan · Consultation · South Branch/})).toHaveAttribute("aria-pressed","false");
    await expect(dialog.getByRole("button",{name:/Riley · Consultation · South Branch/})).toHaveCount(0);
    await expect(dialog.getByRole("button",{name:/Morgan · Follow-up · South Branch/})).toHaveCount(0);
    await expect(reservation).toHaveCount(0);

    await branch("West Branch").click();
    await expect(dialog.getByText(/Your selected service has no available times at this location/)).toBeVisible();
    await expect(dialog.getByRole("button",{name:/Morgan · Follow-up · West Branch/})).toHaveCount(0);
    const recover=dialog.getByRole("button",{name:"Any service",exact:true});
    await expect(recover).toBeVisible();
    expect((await recover.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if(width===390){
      await recover.scrollIntoViewIfNeeded();
      await page.screenshot({path:info.outputPath("winterfell-mobile-branch-service.png"),animations:"disabled"});
    }
    await recover.focus();
    await page.keyboard.press("Enter");
    await expect(recover).toBeFocused();
    await expect(branch("West Branch")).toHaveAttribute("aria-pressed","true");
    await expect(dialog.getByRole("button",{name:/Morgan · Follow-up · West Branch/})).toHaveAttribute("aria-pressed","false");
    await expect(reservation).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
  });
}
