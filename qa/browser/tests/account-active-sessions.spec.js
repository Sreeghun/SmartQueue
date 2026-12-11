import {expect,test} from "@playwright/test";

const currentId="91f178ff-7152-4246-bc7c-21079652c666";
const otherId="aa2ed5fd-1290-4ed4-ad5f-806c4d1fd59d";
const current={session_id:currentId,created_at:"2026-12-11T00:00:00Z",expires_at:"2099-01-02T00:00:00Z",current:true};
const other={...current,session_id:otherId,current:false};
const auth={session_id:currentId,user_id:"synthetic-account",expires_at:current.expires_at,
  can_use_operations:false,can_use_queue:false};

test.use({reducedMotion:"reduce"});
for(const [width,scale] of [[320,200],[390,175]]){
  test(`verified session review and lost response recovery at ${width}px/${scale}%`,async({page},info)=>{
    await page.setViewportSize({width,height:850});
    let reads=0,release;
    const writes=[];
    const held=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname;
      if(path.endsWith("/auth/web/session"))return route.fulfill({json:auth});
      if(path.endsWith("/auth/web/sessions")){
        expect(req.headers()["x-winterfell-session"]).toBe(currentId);
        reads++;
        return route.fulfill({json:reads===1?[{...current,session_id:otherId},current]:reads===2?[current,other]:[current]});
      }
      if(req.method()!=="GET"){
        writes.push({path,ref:req.headers()["x-winterfell-session"]});
        await held;
        return route.fulfill({status:503,json:{message:"Lost response"}});
      }
      return route.fulfill({json:path.endsWith("/tenants")?{items:[],next_cursor:null}:[]});
    });
    await page.goto("/account");
    await page.addStyleTag({content:`html{font-size:${scale}%}`});
    const panel=page.getByRole("region",{name:"Active sessions"});
    const start=panel.getByRole("button",{name:"Review active sessions"});
    const retry=panel.getByRole("button",{name:"Check active sessions again"});
    const review=panel.getByRole("button",{name:"Review sign-out"});
    const confirm=panel.getByRole("button",{name:"Confirm sign-out"});
    const keep=panel.getByRole("button",{name:"Keep session"});
    await expect(start).toBeVisible();
    expect(reads).toBe(0);
    await start.press("Enter");
    await expect(retry).toBeFocused();
    await expect(panel.getByRole("alert")).toHaveText("Active sessions unavailable. Check again.");
    await expect(review).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(review).toHaveCount(1);
    await expect(panel.getByText("Current browser")).toBeVisible();
    await review.press("Enter");
    await expect(keep).toBeFocused();
    for(const button of [keep,confirm]){
      await button.scrollIntoViewIfNeeded();
      expect(await button.evaluate(node=>{
        const box=node.getBoundingClientRect();
        const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
        return box.x>=0&&box.right<=innerWidth+1&&box.width>=44&&box.height>=44&&node.contains(hit);
      })).toBe(true);
    }
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll("body *")).filter(node=>node.getBoundingClientRect().right>innerWidth+1 || node.scrollWidth>node.clientWidth+5)
      .slice(0,25).map(node=>[node.tagName,node.className,node.getBoundingClientRect().right,node.scrollWidth,node.clientWidth]));
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),JSON.stringify(overflow)).toBeLessThanOrEqual(width);
    if(width===390)await panel.screenshot({path:info.outputPath("winterfell-account-session-review.png"),animations:"disabled",
      style:"nextjs-portal,.wf-global-skip{display:none}"});
    await page.keyboard.press("Escape");
    await expect(review).toBeFocused();
    expect(writes).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(keep).toBeFocused();
    try{
      await confirm.press("Enter");
      await expect(panel.getByRole("button",{name:"Checking sessions…"})).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(confirm).toHaveCount(0);
      await expect.poll(()=>writes.length).toBe(1);
    }finally{release();}
    await expect(retry).toBeFocused();
    await expect(panel.getByRole("alert")).toHaveText("Sign-out not confirmed. Check active sessions before trying again.");
    expect(reads).toBe(2);
    await page.keyboard.press("Enter");
    await expect(panel.getByText("This browser is your only active session.")).toBeVisible();
    await expect(panel.getByRole("button",{name:"Refresh sessions"})).toBeFocused();
    await expect(review).toHaveCount(0);
    expect(writes).toEqual([{path:`/api/v1/auth/web/sessions/${otherId}/revoke`,ref:currentId}]);
    expect(reads).toBe(3);
  });
}
