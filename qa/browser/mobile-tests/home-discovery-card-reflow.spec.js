import {expect,test} from "@playwright/test";

const businessNames=["Sample branch studio with a deliberately long business name", "Sample wider community wellness and appointment centre"];
const slots=businessNames.map((business,i)=>({
  id:"home-slot-"+i,tenant_id:["31883db4-e390-4d0c-9b74-20bee9a960ff","41883db4-e390-4d0c-9b74-20bee9a960ff"][i],business,
  category:"salon",service:"Consultation",professional:"Sample professional",specialty:"Wellness",
  timezone:"Asia/Kolkata",branch_name:"Sample branch",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,starts_at:"2026-12-12T10:00:00Z",ends_at:"2026-12-12T10:30:00Z",
  estimated_start:"2026-12-12T10:00:00Z",estimated_finish:"2026-12-12T10:30:00Z",upper_finish:"2026-12-12T10:30:00Z",
}));
for(const width of [320,390]){
  test(`Home discovery is reachable by keyboard and vertical scroll at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      if(route.request().method()!=="GET")writes.push(route.request().url());
      return new URL(route.request().url()).pathname.endsWith("/schedule/catalog")
        ?route.fulfill({json:slots}):route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    const heading=page.getByRole("heading",{name:"Discover your next visit"});
    await expect(heading).toBeVisible();
    const [first,second]=businessNames.map(name=>page.getByRole("button",{name:"Explore appointments for "+name}));
    await page.addStyleTag({content:'[role="button"] [dir="auto"]{font-size:25px!important;line-height:1.35!important}'});
    await expect(second.getByText(businessNames[1],{exact:true})).toHaveCSS("font-size","25px");
    const firstBox=await first.boundingBox(),secondBox=await second.boundingBox();
    expect(secondBox.y).toBeGreaterThanOrEqual(firstBox.y+firstBox.height+12);
    for(const box of [firstBox,secondBox]){
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await first.focus();
    await page.keyboard.press("Tab");
    await expect(second).toBeFocused();
    await expect(second).toBeInViewport();
    const name=second.getByText(businessNames[1],{exact:true});
    await name.evaluate(node=>node.scrollIntoView({block:"center"}));
    await expect(name).toBeInViewport();
    expect(await name.evaluate(node=>{
      const r=document.createRange();r.selectNodeContents(node);
      return [...r.getClientRects()].every(rect=>rect.left>=0&&rect.right<=innerWidth);
    })).toBe(true);
    if(width===390)await second.screenshot({path:info.outputPath("synthetic-home-discovery-card.png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab",{name:"Explore",exact:true})).toHaveAttribute("aria-selected","true");
    await expect(page.getByRole("textbox",{name:"Search",exact:true})).toHaveValue(businessNames[1]);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([]);
  });
}
