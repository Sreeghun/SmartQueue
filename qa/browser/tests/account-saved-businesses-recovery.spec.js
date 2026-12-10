import {expect,test} from "@playwright/test";

const session={session_id:"saved-audit-session",user_id:"sample-account",expires_at:"2099-01-02T00:00:00Z",
  can_use_operations:false,can_use_queue:false};
const business={id:"31883db4-e390-4d0c-9b74-20bee9a960ff",name:"Synthetic saved studio",category:"salon"};
const name="Saved businesses";
const panel=page=>page.getByRole("region",{name});
const retry=page=>panel(page).getByRole("button",{name:"Refresh saved businesses"});

async function setup(page){
  const reads=[],writes=[],fixtures=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/web/session")return route.fulfill({json:session});
    if(path==="/api/v1/tenants"||path.startsWith("/api/v1/appointment-waitlist"))
      return route.fulfill({json:{items:[]}});
    if(path==="/api/v1/account/favorites"){
      reads.push(path);
      expect(req.method()).toBe("GET");
      expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
      return route.fulfill(await(fixtures.shift()??{json:[]}));
    }
    if(path.startsWith("/api/v1/account/favorites/")){
      writes.push([req.method(),path,req.postDataJSON()]);
      expect(req.headers()["x-winterfell-session"]).toBe(session.session_id);
      return route.fulfill({status:503,json:{message:"Not confirmed"}});
    }
    return route.fulfill({json:[]});
  });
  return {reads,writes,fixtures};
}

test.use({viewport:{width:320,height:790},reducedMotion:"reduce"});

test("malformed successful reads do not become visible rows or a genuinely empty saved list",async({page},info)=>{
  const {fixtures,reads,writes}=await setup(page);
  fixtures.push({json:null},{json:{items:[]}},{json:[business,{...business,id:"invalid"}]},{json:[]});
  await page.goto("/account#saved-businesses");
  await panel(page).scrollIntoViewIfNeeded();
  for(let index=0;index<3;index++){
    await expect.poll(()=>reads.length).toBe(index+1);
    await expect(panel(page).getByRole("alert")).toHaveText("Saved businesses could not be read. Try refreshing.");
    await expect(panel(page).getByText("No saved businesses yet.")).toHaveCount(0);
    await expect(panel(page).getByRole("link",{name:/Open .* profile/})).toHaveCount(0);
    await expect(panel(page).getByRole("button",{name:/Remove .* from saved businesses/})).toHaveCount(0);
    await retry(page).focus();
    if(index===0){
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      expect((await retry(page).boundingBox()).height).toBeGreaterThanOrEqual(44);
      await panel(page).screenshot({path:info.outputPath("winterfell-saved-businesses-retry.png"),
        animations:"disabled",style:"nextjs-portal{display:none}"});
    }
    await page.keyboard.press("Enter");
  }
  await expect(panel(page).getByText("No saved businesses yet.")).toBeVisible();
  await expect(retry(page)).toBeFocused();
  expect(writes).toEqual([]);
});

test("an unconfirmed removal recovers through one read, retaining keyboard focus",async({page})=>{
  const {fixtures,reads,writes}=await setup(page);
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  fixtures.push({json:[business]},held);
  await page.goto("/account#saved-businesses");
  const remove=panel(page).getByRole("button",{name:"Remove "+business.name+" from saved businesses"});
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("alert")).toHaveText("Removal couldn’t be confirmed. Refresh the list before trying again.");
  await expect(retry(page)).toBeFocused();
  await expect(remove).toHaveCount(0);
  try{
    await page.keyboard.press("Enter");
    await expect(panel(page).getByRole("status")).toHaveText("Loading saved businesses…");
    await page.keyboard.press("Enter");
    await expect(retry(page)).toBeFocused();
    await expect.poll(()=>reads.length).toBe(2);
  }finally{release({json:[]});}
  await expect(panel(page).getByText("No saved businesses yet.")).toBeVisible();
  await expect(retry(page)).toBeFocused();
  expect(writes).toEqual([["POST","/api/v1/account/favorites/"+business.id,{saved:false}]]);
});

test("an unmounted Account aborts its private read before a new list renders",async({page})=>{
  const {fixtures,reads,writes}=await setup(page);
  const oldBusiness={...business,name:"Old response must not appear"};
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  fixtures.push(held,{json:[]});
  await page.goto("/account");
  await expect.poll(()=>reads.length).toBe(1);
  const failed=page.waitForEvent("requestfailed",{predicate:req=>new URL(req.url()).pathname==="/api/v1/account/favorites"});
  try{
    await page.getByRole("link",{name:"Customer view"}).click();
    await expect(page).toHaveURL(/\/book$/);
    await failed;
    await page.getByRole("link",{name:"Account",exact:true}).click();
    await expect(panel(page).getByText("No saved businesses yet.")).toBeVisible();
  }finally{release({json:[oldBusiness]});}
  await expect(page.getByText(oldBusiness.name)).toHaveCount(0);
  expect(writes).toEqual([]);
});
