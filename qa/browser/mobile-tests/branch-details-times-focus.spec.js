import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const north="NorthBranchWithALongUnbrokenLocationNameForMobile",south="South Branch";
const address="Unit 4 near SyntheticLandmarkBuildingWithALongUnbrokenAddressReference, Fixture City";
const slot={id:"north-slot",tenant_id:tenant,business:"Synthetic Wellness Studio",category:"salon",service:"Consultation",
  professional:"Test professional",specialty:"Preventive care",timezone:"Asia/Kolkata",branch_name:north,
  allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
  starts_at:"2026-12-12T10:00:00Z",ends_at:"2026-12-12T10:30:00Z",
  estimated_start:"2026-12-12T10:00:00Z",estimated_finish:"2026-12-12T10:30:00Z",upper_finish:"2026-12-12T10:30:00Z"};
const other={...slot,id:"south-slot",branch_name:south,professional:"Different professional"};
test.use({hasTouch:true,reducedMotion:"reduce"});

for(const width of [320,390]){
  test(`${width}px branch details take users to scoped times without choosing one`,async({page})=>{
    await page.setViewportSize({width,height:760});
    await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
    const writes=[],branchReads=[];
    let release;
    const stalled=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.pathname.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
      if(url.pathname.endsWith("/auth/verify-otp"))return route.fulfill({json:{
        access_token:"fixture-branch-session",user_id:"fixture-user",expires_at:"2026-12-14T09:00:00Z",
      }});
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog"))return route.fulfill({json:[slot,other]});
      if(url.pathname.endsWith("/branches")){
        expect(url.pathname).toBe("/api/v1/businesses/"+tenant+"/branches");
        const branch=url.searchParams.get("name");
        branchReads.push(branch);
        expect(req.headers().authorization).toBeUndefined();
        if(branchReads.length===1){
          await stalled;
          return route.fulfill({json:[{name:branch,timezone:"Asia/Kolkata",
            next_appointment:"2026-12-11T10:00:00Z",public_address:"Retired branch snapshot"}]}).catch(()=>undefined);
        }
        return route.fulfill({json:[{name:branch,timezone:"Asia/Kolkata",
          next_appointment:"2026-12-11T10:00:00Z", public_address:address,
          opening_hours:[{weekday:4,opens_at:"09:00",closes_at:"17:00"}]}]});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Profile",exact:true}).press("Enter");
    await page.getByRole("textbox",{name:"Email",exact:true}).fill("details@example.test");
    await page.getByRole("button",{name:"Request code",exact:true}).press("Enter");
    await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
    await page.getByRole("button",{name:"Verify",exact:true}).press("Enter");
    await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("button",{name:north,exact:true}).click();
    const details=dialog.getByRole("button",{name:"View branch details",exact:true});
    const group=dialog.getByRole("heading",{name:"03 / Choose your time",exact:true});
    const jump=dialog.getByRole("button",{name:"Go to available times",exact:true});
    const time=dialog.getByRole("button",{name:new RegExp("Test professional.*Consultation.*"+north)});
    await expect(jump).toHaveCount(0);
    await expect(details).toHaveAttribute("aria-expanded","false");
    await expect(details).not.toHaveAttribute("aria-controls");
    await details.press("Enter");
    const hide=dialog.getByRole("button",{name:"Hide branch details",exact:true});
    await expect(hide).toBeFocused();
    await expect(hide).toHaveAttribute("aria-expanded","true");
    const panelId=await hide.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const controlled=dialog.locator('[id='+JSON.stringify(panelId)+']');
    await expect(controlled.getByText("Loading branch details.",{exact:true})).toBeVisible();
    await expect.poll(()=>branchReads.length).toBe(1);
    await expect(dialog.getByText("Loading branch details.",{exact:true})).toBeVisible();
    try{
      await page.clock.fastForward(11_000);
      const retry=dialog.getByRole("button",{name:"Retry branch opening hours",exact:true});
      await expect(retry).toBeVisible();
      await expect(dialog.getByRole("alert").filter({hasText:"Could not load branch opening hours."})).toBeVisible();
      expect(branchReads).toEqual([north]);
      expect(writes).toEqual([]);
      await retry.press("Enter");
      await expect.poll(()=>branchReads.length).toBe(2);
      await expect(retry).toBeFocused();
    }finally{release();}
    await expect(dialog.getByText("Next published appointment",{exact:true})).toBeVisible();
    await expect(dialog.getByText("Retired branch snapshot",{exact:true})).toHaveCount(0);
    const branchPanel=hide.locator("..");
    await expect(controlled.getByText(address,{exact:true})).toBeVisible();
    const publishedAddress=branchPanel.getByText(address,{exact:true});
    const branchName=branchPanel.getByText(north,{exact:true});
    await expect(publishedAddress).toBeVisible();
    for(const label of [branchName,publishedAddress]){
      await label.evaluate(node=>{node.style.fontSize="26px";node.style.lineHeight="1.4";});
      expect(await label.evaluate(node=>{
        const box=node.getBoundingClientRect(), range=document.createRange();range.selectNodeContents(node);
        return [...range.getClientRects()].every(r=>r.left>=box.left-1&&r.right<=box.right+1);
      })).toBe(true);
    }
    const externalMap=branchPanel.getByRole("link",{name:"Search in Google Maps",exact:true});
    await expect(externalMap).toBeVisible();
    const [addressBounds,mapBounds]=await Promise.all([publishedAddress.boundingBox(),externalMap.boundingBox()]);
    expect(addressBounds.y+addressBounds.height).toBeLessThanOrEqual(mapBounds.y);
    expect(mapBounds.height).toBeGreaterThanOrEqual(44);
    await expect(jump).toBeVisible();
    await page.addStyleTag({content:'[aria-label="Go to available times"] > [dir]{font-size:26px !important;line-height:1.4 !important}'});
    await expect(jump.locator("[dir]").first()).toHaveCSS("font-size","26px");
    await jump.evaluate(node=>node.scrollIntoView({block:"center"}));
    const box=await jump.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    expect(await jump.evaluate(node=>{
      const box=node.getBoundingClientRect(),range=document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].every(b=>b.left>=box.left-1&&b.right<=box.right+1)&&
        node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    })).toBe(true);
    if(width===320)await jump.press("Enter");
    else await jump.tap();
    await expect(group).toBeFocused();
    await expect(group).toBeInViewport();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    await expect(time).toHaveAttribute("aria-pressed","false");
    await expect(dialog.getByRole("button",{name:/Different professional.*Consultation.*South Branch/})).toHaveCount(0);
    if(width===320){
      await page.keyboard.press("Tab");
      await expect(time).toBeFocused();
      await page.keyboard.press("Enter");
    }else await time.tap();
    const review=dialog.getByText("Your reservation",{exact:true});
    await expect(review).toBeVisible();
    await hide.press("Enter");
    await expect(details).toBeFocused();
    await expect(details).toHaveAttribute("aria-expanded","false");
    await expect(controlled).toHaveCount(0);
    await expect(review).toBeVisible();
    expect(branchReads).toEqual([north,north]);
    expect(writes).toEqual([]);
  });
}
