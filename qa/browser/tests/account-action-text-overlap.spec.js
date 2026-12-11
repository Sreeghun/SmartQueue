import {expect,test} from "@playwright/test";

const session={session_id:"account-large-text-fixture",user_id:"fixture-account",expires_at:"2099-01-02T00:00:00Z",
  can_use_operations:false,can_use_queue:false};
const profile={id:"745a428e-5785-44c9-a956-495a36c04500",
  name:"LongSyntheticDependentNameWithoutSeparatorsForTheTextReflowExampleAccount"};
const device={session_id:"fixture-this-device",current:true,created_at:"2026-12-08T10:00:00Z",expires_at:"2099-01-02T00:00:00Z"};

async function hitTarget(locator){
  await expect(locator).toBeVisible();
  await locator.evaluate(node=>node.scrollIntoView({block:"center"}));
  return locator.evaluate(node=>{
    const r=node.getBoundingClientRect(),range=document.createRange();
    range.selectNodeContents(node);
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    const text=[...node.childNodes].find(child=>child.nodeType===Node.TEXT_NODE);
    const wordsFit=!!text&&[...text.textContent.matchAll(/\S+/g)].every(match=>{
      const word=document.createRange();
      word.setStart(text,match.index);word.setEnd(text,match.index+match[0].length);
      return word.getClientRects().length===1;
    });
    return {
      target:r.width>=44&&r.height>=44,hit:!!hit&&node.contains(hit),withinViewport:r.left>=0&&r.right<=innerWidth+1,
      wordsFit, textContained:[...range.getClientRects()].every(line=>line.left>=r.left-1&&line.right<=r.right+1&&line.top>=r.top-1&&line.bottom<=r.bottom+1),
    };
  });
}
const reachable={target:true,hit:true,withinViewport:true,wordsFit:true,textContained:true};

test.use({reducedMotion:"reduce"});

for(const [width,height,scale] of [[320,790,200],[390,844,175],[768,900,200],[1280,900,150]]){
  test(`${width}px ${scale}% Account keeps dependent name, form, review and navigation reachable`,async({page},info)=>{
    await page.setViewportSize({width,height});
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(req.method()!=="GET"){writes.push([req.method(),path]);return route.fulfill({status:405,json:{}});}
      if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
      if(path.endsWith("/auth/web/sessions"))return route.fulfill({json:[device]});
      if(path.endsWith("/account/dependents"))return route.fulfill({json:{items:[profile]}});
      if(path.endsWith("/tenants"))return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });
    await page.goto("/account");
    await page.addStyleTag({content:`html{font-size:${scale}%}`});
    const summary=page.locator("#dependents summary");
    await summary.focus();await page.keyboard.press("Enter");
    const row=page.locator("#dependents article").filter({hasText:profile.name});
    const archive=row.getByRole("button",{name:"Archive "+profile.name,exact:true});
    expect(await hitTarget(archive)).toEqual(reachable);
    const readName=await row.getByText(profile.name,{exact:true}).evaluate(node=>{
      const parent=node.closest("article").getBoundingClientRect(),range=document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].every(line=>line.left>=parent.left&&line.right<=parent.right);
    });
    expect(readName).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await archive.focus();await page.keyboard.press("Enter");
    const keep=row.getByRole("button",{name:"Keep profile",exact:true});
    const confirm=row.getByRole("button",{name:"Confirm archive",exact:true});
    await expect(keep).toBeFocused();
    expect(await hitTarget(keep)).toEqual(reachable);
    expect(await hitTarget(confirm)).toEqual(reachable);
    if(width===320)await row.locator(".sq-actions").screenshot({path:info.outputPath("winterfell-dependent-review-large-text.png"),animations:"disabled",
      style:"nextjs-portal,.wf-global-skip{display:none}"});
    await page.keyboard.press("Enter");
    await expect(archive).toBeFocused();
    expect(await hitTarget(page.getByRole("button",{name:"Submit business application",exact:true}))).toEqual(reachable);
    expect(await hitTarget(page.getByRole("button",{name:"Review active sessions",exact:true}))).toEqual(reachable);
    await expect(page.getByRole("link",{name:"Customer view",exact:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
