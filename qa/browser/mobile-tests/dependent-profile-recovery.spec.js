import {expect,test} from "@playwright/test";

const dependent={id:"sample-one",name:"Synthetic dependent"};
const account={access_token:"mobile-fixture-one",user_id:"mobile-user-one",expires_at:"2026-12-11T10:00:00Z"};
const second={...account,access_token:"mobile-fixture-two",user_id:"mobile-user-two"};
const endpoint="/api/v1/account/dependents";

async function setup(page,respond,mutate){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[],reads=[];let login=0;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:++login===1?account:second});
    if(path==="/api/v1/auth/logout")return route.fulfill({status:204});
    if(path===endpoint&&req.method()==="GET"){
      reads.push(req.headers().authorization);
      return route.fulfill(await respond(reads.length,reads.at(-1)));
    }
    if(path.startsWith(endpoint)){
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await mutate());
    }
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  return {writes,reads};
}
async function signIn(page){
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
}

test.use({reducedMotion:"reduce"});

test("320px dependent profiles distinguish malformed from empty and retry with stable focus",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[null,dependent]}}:pending);
  await signIn(page);
  const retry=page.getByRole("button",{name:"Retry profiles",exact:true});
  await expect(page.getByText("Dependent profiles are unavailable.",{exact:true})).toBeVisible();
  await expect(page.getByText("No active dependent profiles.",{exact:true})).toHaveCount(0);
  await expect(page.getByText(dependent.name,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Add dependent",exact:true})).toHaveCount(0);
  await retry.focus();
  expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Dependent profiles",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-dependent-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(()=>fixture.reads.length).toBe(2);
  }finally{release({json:{items:[]}});}
  await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(retry).toHaveCount(0);
  expect(fixture.writes).toEqual([]);
});

test("390px uncertain create only issues one write and a late account response cannot render after switch",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,(n,authorization)=>authorization.endsWith(second.access_token)?{json:{items:[]}}:
    n===1?{json:{items:[dependent]}}:pending,()=>({status:503,json:{message:"Write not confirmed"}}));
  await signIn(page);
  await page.getByRole("textbox",{name:"Dependent name"}).fill("Uncertain draft");
  await page.getByRole("checkbox",{name:/I confirm I have permission/}).click();
  await page.getByRole("button",{name:"Add dependent",exact:true}).click();
  try{
    await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
    await expect(page.getByRole("button",{name:"Archive "+dependent.name,exact:true})).toHaveCount(0);
    await expect.poll(()=>fixture.reads.length).toBe(2);
    await page.getByRole("button",{name:"Sign out",exact:true}).click();
    await signIn(page);
    await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
  }finally{release({json:{items:[dependent]}});}
  await expect(page.getByText(dependent.name,{exact:true})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Dependent name"})).toHaveValue("");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(fixture.writes).toEqual([{method:"POST",body:{name:"Uncertain draft",confirm_authority:true}}]);
});
