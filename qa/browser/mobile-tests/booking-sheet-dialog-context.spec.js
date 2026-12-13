import {expect,test} from "@playwright/test";

const businessNames=[
  "Synthetic Riverside Children's Appointments and Family Wellness Centre",
  "Synthetic Westside Specialist Community Wellness and Appointment Studio",
];
const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slots=businessNames.map((business,i)=>({
  id:"fixture-slot-"+i,tenant_id:["31883db4-e390-4d0c-9b74-20bee9a960ff","41883db4-e390-4d0c-9b74-20bee9a960ff"][i],
  business,service:"Consultation",professional:"Sample practitioner",timezone:"Asia/Kolkata",allocation:"appointment",
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end,branch_name:"Sample branch",
  category:"salon",specialty:"Styling",duration_min:30,buffer_min:0,available:true,published:true,
}));

for(const width of [320,390])test(`${width}px booking dialog names the selected business and restores keyboard context`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-12T09:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET"){writes.push(url.pathname);return route.fulfill({status:501});}
    if(url.pathname.endsWith("/schedule/catalog")){
      const tenant=url.searchParams.get("tenant_id");
      return route.fulfill({json:tenant?slots.filter(slot=>slot.tenant_id===tenant):slots});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  for(const [index,business] of businessNames.entries()){
    const opener=page.getByText(business,{exact:true}).locator("..").getByRole("button",{name:"Explore availability",exact:true});
    await opener.press("Enter");
    const dialog=page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName("Appointment availability for "+business);
    await expect(dialog.getByText(business,{exact:true})).toHaveCSS("font-size","26px");
    const close=dialog.getByRole("button",{name:"Close",exact:true});
    await expect.poll(()=>dialog.evaluate(node=>node.contains(document.activeElement))).toBe(true);
    expect((await close.boundingBox()).height).toBeGreaterThanOrEqual(44);
    if(index===0)await page.keyboard.press("Escape");else await close.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
  expect(writes).toEqual([]);
});
