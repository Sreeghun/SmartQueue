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

for(const width of [320,390])test(`${width}px widening booking filters preserves explicit branch and visit preferences`,async({page})=>{
  await page.setViewportSize({width,height:810});
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  const writes=[],detailReads=[];
  const priced=rows.map(row=>({...row,price_currency:"INR",price_minor:row.service==="Follow-up"?25000:15000}));
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),q=url.searchParams;
    if(req.method()!=="GET")writes.push(url.pathname);
    if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
    const search=q.get("service"),budget=q.get("max_price_minor"),tenantId=q.get("tenant_id");
    if(tenantId)detailReads.push([search,budget]);
    return route.fulfill({json:priced.filter(r=>(!search||r.service===search)&&(!budget||r.price_minor<=Number(budget)))});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).click();
  await page.getByRole("textbox",{name:"Search by service",exact:true}).fill("Consultation");
  await page.getByRole("button",{name:"Find service",exact:true}).click();
  await page.getByRole("textbox",{name:"Maximum service price (₹)",exact:true}).fill("200");
  await page.getByRole("button",{name:"Apply budget",exact:true}).click();
  await expect(page.getByText("Consultation · Listed price ₹150.00",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Explore availability",exact:true}).click();
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:25px!important;line-height:1.35!important}'});
  const dialog=page.getByRole("dialog"),button=(name)=>dialog.getByRole("button",{name});
  const south=button(/^South Branch$/),service=button(/^Consultation · 30 min/),professional=button(/Morgan.*Consultations/);
  const time=button(/Morgan · Consultation · South Branch/),reservation=dialog.getByText("Your reservation",{exact:true});
  await south.press("Enter");
  await service.press("Enter");
  await dialog.getByText("Morgan",{exact:true}).click();
  await expect(professional).toHaveAttribute("aria-pressed","true");
  for(const [label,expected] of [["Show all services here",[null,"20000"]],["Clear budget here",[null,null]]]){
    await time.press("Enter");
    await expect(reservation).toBeVisible();
    const control=button(label);
    await control.scrollIntoViewIfNeeded();
    const box=await control.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    await control.press("Enter");
    await expect.poll(()=>detailReads.at(-1)).toEqual(expected);
    await expect(south).toHaveAttribute("aria-pressed","true");
    await expect(service).toHaveAttribute("aria-pressed","true");
    await expect(professional).toHaveAttribute("aria-pressed","true");
    await expect(time).toHaveAttribute("aria-pressed","false");
    await expect(button(/Morgan · Consultation · North Branch/)).toHaveCount(0);
    await expect(button(/Riley · Consultation · South Branch/)).toHaveCount(0);
    await expect(reservation).toHaveCount(0);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(writes).toEqual([]);
});
