import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const branch="East & Central",west="West Branch";
const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"slot",tenant_id:id,business:"Synthetic Branch Studio",category:"salon",
  service:"Sample cut",professional:"Sample Stylist",specialty:"",timezone:"Asia/Kolkata",branch_name:branch,
  allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};
const checked={
  name:branch,timezone:"Asia/Kolkata",next_appointment:"2026-12-10T23:00:20Z",
  opening_hours:[{weekday:4,opens_at:"09:00",closes_at:"17:00"}],
};
async function setup(page,respond){
  await page.clock.install({time:new Date("2026-12-10T23:00:00Z")});
  const branchReads=[],writes=[],mapOpens=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET")writes.push(url.pathname);
    if(url.pathname.endsWith("/schedule/catalog"))return route.fulfill({json:[slot,{...slot,id:"west",branch_name:west}]});
    if(url.pathname.includes("/branches")){
      expect(url.pathname).toBe("/api/v1/businesses/"+id+"/branches");
      expect(req.headers().authorization).toBeUndefined();
      expect(req.headers().cookie).toBeUndefined();
      const name=url.searchParams.get("name");branchReads.push(name);
      return route.fulfill(await respond(branchReads.length,name));
    }
    return route.fulfill({status:404,json:{detail:"Synthetic unrelated request"}});
  });
  await page.addInitScript(()=>{window.open=()=>{window.branchMapOpened=true;return null;};});
  await page.context().addCookies([{name:"synthetic-cookie",value:"ignored",url:"http://127.0.0.1:3456"}]);
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore"}).click();
  await page.getByRole("button",{name:"Explore availability",exact:true}).click();
  await page.getByRole("button",{name:branch,exact:true}).click();
  expect(branchReads).toEqual([]);
  return {branchReads,writes,mapOpens};
}

test.use({reducedMotion:"reduce"});

test("320px selected branch hint displays the branch-local time, expires at its start, and rechecks without booking",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const f=await setup(page,n=>n===1?{json:[checked]}:pending);
  await page.getByRole("button",{name:"View branch details",exact:true}).press("Enter");
  await expect(page.getByText("Next published appointment",{exact:true})).toBeVisible();
  await expect(page.getByText(/11 Dec 2026.*4:30 am.*Asia\/Kolkata/)).toBeVisible();
  await expect(page.getByText("Business-provided hours (Asia/Kolkata). Check appointment availability for holiday changes.")).toBeVisible();
  await expect(page.getByText("Your reservation",{exact:true})).toHaveCount(0);
  await page.getByText("Next published appointment",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-branch-appointment.png"),animations:"disabled"});
  const booking=page.getByRole("button",{name:/Sample Stylist · Sample cut · East/});
  await page.clock.fastForward(21_000);
  await expect(page.getByText("Next published appointment",{exact:true})).toHaveCount(0);
  await expect(page.getByText("The next appointment needs a fresh check.")).toBeVisible();
  await expect(page.getByText("09:00–17:00",{exact:true})).toBeVisible();
  await expect(booking).toBeVisible();
  const retry=page.getByRole("button",{name:"Check branch details again",exact:true});
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>f.branchReads).toEqual([branch,branch]);
  }finally{release({json:[{...checked,next_appointment:"2026-12-12T10:00:00Z"}]});}
  await expect(page.getByText(/12 Dec 2026.*3:30 pm.*Asia\/Kolkata/)).toBeVisible();
  await expect(page.getByRole("button",{name:"Retry branch opening hours",exact:true})).toBeFocused();
  await expect(page.getByText("Your reservation",{exact:true})).toHaveCount(0);
  expect(f.writes).toEqual([]);
  expect(await page.evaluate(()=>!!window.branchMapOpened)).toBe(false);
});

test.describe("touch browser",()=>{
  test.use({hasTouch:true});
  test("390px exact branch scope rejects wrong branch rows and touch still leaves time selection explicit",async({page})=>{
    await page.setViewportSize({width:390,height:844});
    const f=await setup(page,(n,name)=>({json:[n===1?{...checked,name:west}:name===branch?
      {...checked,next_appointment:"2026-12-12T10:00:00Z"}:{...checked,name:west,next_appointment:"2026-12-12T11:00:00Z"}]}));
    const open=page.getByRole("button",{name:"View branch details",exact:true});
    await open.tap();
    await expect(page.getByText(/Could not load branch opening hours/)).toBeVisible();
    await expect(page.getByText("Next published appointment",{exact:true})).toHaveCount(0);
    await page.getByRole("button",{name:"Retry branch opening hours",exact:true}).tap();
    await expect(page.getByText(/12 Dec 2026.*3:30 pm.*Asia\/Kolkata/)).toBeVisible();
    await page.getByRole("button",{name:west,exact:true}).tap();
    await expect(page.getByText(/12 Dec 2026.*3:30 pm.*Asia\/Kolkata/)).toHaveCount(0);
    await open.tap();
    await expect(page.getByText(/12 Dec 2026.*4:30 pm.*Asia\/Kolkata/)).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByText("Your reservation",{exact:true})).toHaveCount(0);
    expect(f.branchReads).toEqual([branch,branch,west]);
    expect(f.writes).toEqual([]);
  });
});
