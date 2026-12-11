import {expect,test} from "@playwright/test";

for (const width of [320,390]) {
  test(`Explore sort follows search and fits enlarged text at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:760});
    await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
    const requests=[];
    await page.route("**/api/v1/**",route=>{
      requests.push(route.request().method());
      return route.fulfill({json:[]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await expect.poll(()=>requests.length).toBeGreaterThan(0);
    const search=page.getByRole("textbox",{name:"Search",exact:true});
    const sort=page.getByRole("radiogroup",{name:"Sort appointments"});
    const soonest=sort.getByRole("radio",{name:"Soonest available"});
    const price=sort.getByRole("radio",{name:"Lowest listed service price"});
    await expect(page.getByRole("heading",{name:"Sort appointments"})).toBeVisible();
    await page.addStyleTag({content:'[role="radiogroup"][aria-label="Sort appointments"] [dir="auto"]{font-size:29px!important;line-height:1.4!important}'});
    await expect(price.getByText("Lowest listed service price")).toHaveCSS("font-size","29px");
    await search.focus();
    await page.keyboard.press("Tab");
    await expect(soonest).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(price).toBeFocused();
    await expect(price).toHaveAttribute("aria-checked","true");
    await expect(price).toBeInViewport();
    const first=await soonest.boundingBox(),second=await price.boundingBox();
    expect(second.y).toBeGreaterThanOrEqual(first.y+first.height);
    for(const item of [soonest,price]){
      const layout=await item.evaluate(node=>{
        const range=document.createRange();
        range.selectNodeContents(node.firstElementChild);
        const box=node.getBoundingClientRect();
        return {height:box.height,left:box.left,right:box.right,
          fits:[...range.getClientRects()].every(rect=>rect.left>=box.left&&rect.right<=box.right)};
      });
      expect(layout.height).toBeGreaterThanOrEqual(44);
      expect(layout.left).toBeGreaterThanOrEqual(0);
      expect(layout.right).toBeLessThanOrEqual(width);
      expect(layout.fits).toBe(true);
    }
    if(width===390){
      const heading=page.getByRole("heading",{name:"Sort appointments"});
      await heading.evaluate(node=>node.parentElement.previousElementSibling.scrollIntoView({block:"start"}));
      const searchBox=await search.boundingBox(),panelBox=await heading.locator("..").boundingBox();
      await page.screenshot({path:info.outputPath("winterfell-explore-sort-enlarged.png"),animations:"disabled",
        clip:{x:panelBox.x,y:searchBox.y,width:panelBox.width,height:panelBox.y+panelBox.height-searchBox.y}});
    }
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button",{name:"Open appointment waitlist"})).toBeFocused();
    expect(requests.every(method=>method==="GET")).toBe(true);
  });
}
