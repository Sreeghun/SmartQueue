import {expect,test} from "@playwright/test";

for(const width of [320,390])test("Explore no-match recheck and focused clearing preserve other choices at "+width,async({page})=>{
  await page.setViewportSize({width,height:790});
  const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const start=day+"T08:00:00Z",end=day+"T08:30:00Z";
  const slot={id:"recovery-slot",tenant_id:"recovery-tenant",service_id:"fixture-service",professional_id:"fixture-prof",
    business:"Fixture Studio",category:"salon",timezone:"UTC",branch_name:"Fixture Branch",service:"Consultation",
    professional:"Fixture professional",specialty:"Synthetic",starts_at:start,ends_at:end,estimated_start:start,
    estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};
  const reads=[],writes=[];
  let combined=0,release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),q=url.searchParams;
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      reads.push([q.get("service"),q.get("locality"),q.get("visit_day"),q.get("finish_by")]);
      if(q.has("service")&&q.has("locality")&&q.has("finish_by")){
        combined++;
        if(combined===1)return route.fulfill({status:503,json:{}});
        if(combined===2){await pending;return route.fulfill({json:[]});}
      }
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({status:401,json:{}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  const text=page.getByRole("textbox",{name:"Search",exact:true});
  const service=page.getByRole("textbox",{name:"Search by service",exact:true});
  const area=page.getByRole("textbox",{name:"Search by area or city",exact:true});
  const date=page.getByRole("textbox",{name:"Visit date (YYYY-MM-DD)",exact:true});
  const finish=page.getByRole("textbox",{name:"Estimated finish by across businesses (HH:MM)",exact:true});
  const result=page.getByRole("button",{name:"Explore availability",exact:true});
  const retry=page.getByRole("button",{name:"Retry search",exact:true});
  const empty=page.getByText("No available appointments found.",{exact:true});
  const priceOrder=page.getByRole("radio",{name:"Lowest listed service price",exact:true});
  await text.fill("Fixture");
  await service.fill("Consultation");
  await page.getByRole("button",{name:"Find service",exact:true}).click();
  await area.fill("North");
  await page.getByRole("button",{name:"Find area",exact:true}).click();
  await date.fill(day);
  await page.getByRole("button",{name:"Apply visit date",exact:true}).click();
  await finish.fill("10:00");
  await priceOrder.click();
  await page.getByRole("button",{name:"Apply discovery finish-by filter",exact:true}).click();
  await expect(retry).toBeVisible();
  await expect(result).toHaveCount(0);
  await expect(empty).toHaveCount(0);
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  await retry.focus();
  const box=await retry.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await expect(page.getByText("Finding matching appointments.",{exact:true})).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(()=>combined).toBe(2);
    expect(reads.at(-1)).toEqual(["Consultation","North",day,"10:00"]);
  }finally{release();}
  await expect(empty).toBeVisible();
  await expect(retry).toBeFocused();
  await expect(text).toHaveValue("Fixture");
  await expect(finish).toHaveValue("10:00");
  await expect(priceOrder).toBeChecked();

  await page.getByRole("button",{name:"Clear service filter",exact:true}).click();
  await expect(service).toBeFocused();
  await expect(service).toHaveValue("");
  await expect(result).toBeVisible();
  expect(reads.at(-1)).toEqual([null,"North",day,"10:00"]);
  await page.getByRole("button",{name:"Clear discovery finish-by filter",exact:true}).click();
  await expect(finish).toBeFocused();
  await expect(finish).toHaveValue("");
  await expect.poll(()=>reads.at(-1)).toEqual([null,"North",day,null]);

  await text.fill("No such studio");
  await expect(empty).toBeVisible();
  await page.getByRole("button",{name:"Clear advanced filters",exact:true}).click();
  await expect(service).toBeFocused();
  await expect(text).toHaveValue("No such studio");
  await expect(area).toHaveValue("");
  await expect(date).toHaveValue("");
  await expect(finish).toHaveCount(0);
  await expect(priceOrder).toBeChecked();
  expect(writes).toEqual([]);
});
