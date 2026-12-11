import {expect,test} from "@playwright/test";

const authority="I confirm I have permission to book appointments for this person.";
const session={access_token:"synthetic-family-authority-test",user_id:"family-fixture-account",expires_at:"2026-12-11T10:00:00Z"};
const endpoint="/api/v1/account/dependents";
test.use({hasTouch:true,reducedMotion:"reduce"});

async function setup(page,width){
  await page.setViewportSize({width,height:760});
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==="/api/v1/auth/login")return route.fulfill({json:{challenge_id:"synthetic-challenge"}});
    if(path==="/api/v1/auth/verify-otp")return route.fulfill({json:session});
    if(path===endpoint&&req.method()==="GET"){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      return route.fulfill({json:{items:[]}});
    }
    if(req.method()!=="GET")writes.push({path,body:req.postDataJSON()});
    if(path.startsWith(endpoint))return route.fulfill({status:409,json:{code:"TEST_ONLY"}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile",exact:true}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("family-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await expect(page.getByText("No active dependent profiles.",{exact:true})).toBeVisible();
  return writes;
}
async function reachable(control,width){
  await control.evaluate(node=>node.scrollIntoView({block:"center"}));
  const box=await control.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await control.evaluate(node=>{
    const r=node.getBoundingClientRect(),range=document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].every(b=>b.left>=r.left-1&&b.right<=r.right+1)&&
      node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  })).toBe(true);
}

for(const width of [320,390]){
  test(`${width}px dependent consent applies only to the entered name`,async({page},info)=>{
    const writes=await setup(page,width);
    const name=page.getByRole("textbox",{name:"Dependent name",exact:true});
    const checkbox=page.getByRole("checkbox",{name:authority,exact:true});
    const add=page.getByRole("button",{name:"Add dependent",exact:true});
    await page.addStyleTag({content:`[aria-label="${authority}"] > [dir]{font-size:26px !important;line-height:1.4 !important}`});
    await expect(checkbox.locator("[dir]").first()).toHaveCSS("font-size","26px");
    await expect(checkbox).toBeDisabled();
    await name.fill("Synthetic Taylor");
    await checkbox.focus();
    await page.keyboard.press("Space");
    await expect(add).toBeEnabled();
    await name.fill("  Synthetic Taylor  ");
    await expect(add).toBeEnabled();
    await name.fill("Synthetic Morgan");
    await expect(checkbox).not.toBeChecked();
    await expect(add).toBeDisabled();
    await name.fill("Synthetic Taylor");
    await expect(checkbox).not.toBeChecked();
    await expect(add).toBeDisabled();
    await reachable(checkbox,width);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-dependent-name-consent.png"),animations:"disabled"});
    await name.fill("Synthetic Morgan");
    await checkbox.tap();
    await expect(checkbox).toBeChecked();
    await expect(add).toBeEnabled();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
    await add.click();
    await expect.poll(()=>writes.length).toBe(1);
    expect(writes).toEqual([{path:endpoint,body:{name:"Synthetic Morgan",confirm_authority:true}}]);
  });
}
