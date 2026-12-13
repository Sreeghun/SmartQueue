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
    const query=page.getByRole("textbox",{name:"Search",exact:true});
    await expect(query).toHaveValue(businessNames[1]);
    await expect(query).toBeFocused();
    await expect(query).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("tab",{name:"Home",exact:true}).press("Enter");
    await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
    await expect(query).not.toBeFocused();
    await expect(query).toHaveValue(businessNames[1]);
    expect(writes).toEqual([]);
  });
}

for(const width of [320,390])test(`${width}px Home distinguishes an empty public preview from a failed availability read`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
  let reads=0,release;
  const waiting=new Promise(resolve=>{release=resolve;});
  const unexpected=[];
  await page.route("**/api/v1/**",async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=="GET"||!url.pathname.endsWith("/schedule/catalog")){
      unexpected.push([request.method(),url.pathname]);
      return route.fulfill({status:404,json:{}});
    }
    reads++;
    if(reads===1)return route.fulfill({json:[]});
    if(reads===2)return route.fulfill({status:503,json:{}});
    if(reads===3)await waiting;
    return route.fulfill({json:slots});
  });
  await page.goto("/");
  const empty=page.getByText("No appointments to preview right now.",{exact:true});
  const failed=page.getByRole("alert").filter({hasText:"Could not check appointment availability."});
  const checking=page.getByText("Checking appointment availability.",{exact:true});
  const heading=page.getByRole("heading",{name:"Discover your next visit",exact:true});
  const explore=page.getByRole("button",{name:"Explore appointments",exact:true});
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  await expect(empty).toBeVisible();
  await expect(empty).toHaveCSS("font-size","26px");
  await expect(heading).toBeVisible();
  await expect(failed).toHaveCount(0);
  await explore.focus();
  await page.clock.fastForward(21_000);
  await expect(failed).toBeVisible();
  await expect(empty).toHaveCount(0);
  await expect(explore).toBeFocused();
  try{
    await page.clock.fastForward(21_000);
    await expect(checking).toBeVisible();
    await expect(empty).toHaveCount(0);
    await expect(failed).toHaveCount(0);
  }finally{release();}
  await expect(page.getByRole("button",{name:"Explore appointments for "+businessNames[0],exact:true})).toBeVisible();
  await expect(checking).toHaveCount(0);
  await expect(empty).toHaveCount(0);
  await expect(explore).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab",{name:"Explore",exact:true})).toHaveAttribute("aria-selected","true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

for(const width of [320,390])test(`${width}px Home can recheck a failed public preview without leaving the tab`,async({page})=>{
  await page.setViewportSize({width,height:790});
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  let reads=0,release;
  const waiting=new Promise(resolve=>{release=resolve;});
  const unexpected=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path!=="/api/v1/schedule/catalog"||req.method()!=="GET"||req.headers().authorization){
      unexpected.push([req.method(),path]);return route.fulfill({status:404,json:{}});
    }
    if(++reads===1)return route.fulfill({status:503,json:{}});
    await waiting;
    return route.fulfill({json:slots});
  });
  await page.goto("/");
  await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
  const action=page.getByRole("button",{name:"Check appointment availability",exact:true});
  const heading=page.getByRole("heading",{name:"Discover your next visit",exact:true});
  const first=page.getByRole("button",{name:"Explore appointments for "+businessNames[0],exact:true});
  try{
    await expect(page.getByText("Could not check appointment availability.",{exact:true})).toBeVisible();
    await expect(action).toBeVisible({timeout:2500});
    await action.press("Enter");
    await expect(action).toHaveAttribute("aria-busy","true");
    await expect(action).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads).toBe(2);
    await expect(first).toHaveCount(0);
  }finally{release();}
  await expect(first).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await expect(page.getByRole("tab",{name:"Home",exact:true})).toHaveAttribute("aria-selected","true");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(unexpected).toEqual([]);
  expect(reads).toBe(2);
});
