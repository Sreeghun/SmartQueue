import {expect,test} from "@playwright/test";

for(const width of [320,390,768])test(`only verified search results report a displayed business count at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:850});
  await page.emulateMedia({reducedMotion:"reduce"});
  const date="2026-12-14";
  const start=date+"T08:00:00Z", finish=date+"T08:30:00Z";
  const row=(business,id)=>({id:"slot-"+id,tenant_id:id,business,category:"salon",timezone:"Asia/Kolkata",
    service:"Haircut",professional:"Sample stylist",specialty:"Hair",duration_min:30,buffer_min:0,
    available:true,published:true,allocation:"appointment",starts_at:start,ends_at:finish,
    estimated_start:start,estimated_finish:finish,upper_finish:finish});
  const rows=[row("Sample Maple Studio","maple"),row("Sample Violet Studio","violet")];
  const writes=[];
  let unavailable=false;
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog")){
      if(unavailable)return route.fulfill({json:{not_a_catalog:true}});
      return route.fulfill({json:url.searchParams.get("service")==="None listed"?[]:rows});
    }
    return route.fulfill({status:401,json:{}});
  });
  await page.goto("/book");
  await page.addStyleTag({content:"html{font-size:150%!important}"});
  const discover=page.locator("#discover");
  const count=discover.getByRole("status").filter({hasText:/^Showing/});
  await expect(count).toHaveText("Showing 2 businesses. Each card shows one published appointment time.");
  const search=discover.getByRole("textbox",{name:"Search businesses and categories"});
  await search.pressSequentially("Maple");
  await expect(search).toBeFocused();
  await expect(count).toHaveText("Showing 1 business matching your search and filters. Each card shows one published appointment time.");
  const cards=discover.locator(".wf-business");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Sample Maple Studio");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await count.screenshot({path:info.outputPath("synthetic-discovery-count.png"),animations:"disabled"});
  await search.clear();
  const service=discover.getByRole("textbox",{name:"Search by service"});
  await service.fill("None listed");
  await discover.getByRole("button",{name:"Find service"}).press("Enter");
  await expect(discover.getByText(/No published times match this combination/)).toBeVisible();
  await expect(count).toHaveCount(0);
  unavailable=true;
  await discover.getByRole("button",{name:"Refresh",exact:true}).press("Enter");
  await expect(discover.getByRole("alert")).toBeVisible();
  await expect(count).toHaveCount(0);
  await expect(discover.getByText(/No published times match this combination/)).toHaveCount(0);
  await expect(page.getByRole("dialog",{name:"Book your visit"})).toBeHidden();
  expect(writes).toEqual([]);
});
