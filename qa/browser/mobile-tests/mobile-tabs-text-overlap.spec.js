import {expect,test} from "@playwright/test";

const tabs=[
  ["Home","Home","Make time yours."],
  ["Explore","Explore","Discover your next visit"],
  ["My Token","My Token","Your appointments"],
  ["Notifications","Updates","Updates"],
  ["Profile","Profile","Your account"],
];
test.use({reducedMotion:"reduce"});
for(const [width,height,scale] of [[320,740,200],[390,844,175],[768,900,200]]){
  test(`${width}px ${scale}% text keeps all five tab labels complete and actions in bounds`,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.route("**/api/v1/**",route=>route.fulfill({json:[]}));
    await page.goto("/");
    const bar=page.getByRole("tablist");
    const select=name=>bar.getByRole("tab",{name,exact:true});
    const initial=await select("Explore").getByText("Explore",{exact:true}).evaluate(node=>parseFloat(getComputedStyle(node).fontSize));
    const originalRows=await bar.getByRole("tab").evaluateAll(nodes=>new Set(nodes.map(node=>Math.round(node.getBoundingClientRect().top))).size);
    expect(originalRows).toBe(1);
    expect((await bar.locator("..").boundingBox()).height).toBeGreaterThanOrEqual(60);
    await page.addStyleTag({content:`html{font-size:${scale}%}`});
    const proof=await bar.evaluate((list,paths)=>paths.map(([name,label])=>{
      const tab=[...list.querySelectorAll('[role="tab"]')].find(node=>node.getAttribute("aria-label")===name||node.textContent===label);
      const labelNode=tab&&[...tab.querySelectorAll("div,span")].find(node=>node.childElementCount===0&&node.textContent===label);
      if(!tab||!labelNode)return {name,absent:true};
      const bounds=tab.getBoundingClientRect(),range=document.createRange();
      range.selectNodeContents(labelNode);
      const text=[...range.getClientRects()];
      return {name,font:parseFloat(getComputedStyle(labelNode).fontSize),w:bounds.width,h:bounds.height,
        clipped:!text.length||text.some(r=>r.left<bounds.left-1||r.right>bounds.right+1||r.top<bounds.top-1||r.bottom>bounds.bottom+1),
        truncated:labelNode.scrollWidth>labelNode.clientWidth+1,
        inside:bounds.left>=0&&bounds.right<=innerWidth&&bounds.bottom<=innerHeight+1};
    }),tabs);
    for(const measurement of proof){
      expect(measurement,JSON.stringify({initial,measurement})).toMatchObject({clipped:false,truncated:false,inside:true});
      expect(measurement.font).toBeGreaterThanOrEqual(initial*scale/100-0.5);
      expect(measurement.w).toBeGreaterThanOrEqual(44);
      expect(measurement.h).toBeGreaterThanOrEqual(44);
    }
    const expandedRows=await bar.getByRole("tab").evaluateAll(nodes=>new Set(nodes.map(node=>Math.round(node.getBoundingClientRect().top))).size);
    expect(expandedRows).toBe(width<400?2:1);
    for(const [name,,title] of tabs){
      const tab=select(name);
      await tab.focus();
      await page.keyboard.press("Enter");
      await expect(tab).toHaveAttribute("aria-selected","true");
      await expect(page.getByRole("heading",{name:title,exact:true}).filter({visible:true})).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    const finalCopy=page.getByText("Browser sessions are held in memory.",{exact:true});
    await finalCopy.evaluate(node=>node.scrollIntoView({block:"end"}));
    const [content,tabBar]=await Promise.all([finalCopy.boundingBox(),bar.boundingBox()]);
    expect(content.y+content.height).toBeLessThanOrEqual(tabBar.y+1);
    if(width===320)await page.screenshot({path:info.outputPath("winterfell-mobile-tabs-large-text.png"),animations:"disabled"});
  });
}
