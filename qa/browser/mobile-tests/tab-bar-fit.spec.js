import {expect,test} from "@playwright/test";

const tabs=[
  ["Home","Home"],["Explore","Explore"],["My Token","My Token"],
  ["Notifications","Updates"],["Profile","Profile"],
];

for(const width of [320,390]){
  test(`all five mobile tabs fit and support keyboard selection at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
    await page.route("**/api/v1/**",route=>route.fulfill({json:[]}));
    await page.goto("/");
    const bar=page.getByRole("tablist");
    await expect(bar.getByRole("tab")).toHaveCount(tabs.length);
    const first=bar.getByRole("tab",{name:"Home",exact:true});
    await expect(first).toHaveAttribute("aria-selected","true");
    await first.focus();
    let previousRight=0;
    for(const [name,label] of tabs){
      const tab=bar.getByRole("tab",{name,exact:true});
      if(name!=="Home")await page.keyboard.press("Tab");
      await expect(tab).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(tab).toHaveAttribute("aria-selected","true");
      await expect(tab).toBeFocused();
      await expect(bar.getByRole("tab",{selected:true})).toHaveCount(1);
      const target=await tab.boundingBox();
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      expect(target.x).toBeGreaterThanOrEqual(previousRight-1);
      previousRight=target.x+target.width;
      expect(previousRight).toBeLessThanOrEqual(width+1);
      const text=tab.getByText(label,{exact:true});
      await expect(text).toBeVisible();
      const fits=await text.evaluate(element=>{
        const range=document.createRange();
        range.selectNodeContents(element);
        const lines=Array.from(range.getClientRects());
        for(let node=element;node;node=node.parentElement){
          const bounds=node.getBoundingClientRect();
          if(lines.some(line=>line.left<bounds.left-1||line.right>bounds.right+1||
            line.top<bounds.top-1||line.bottom>bounds.bottom+1))return false;
          if(node.getAttribute("role")==="tab")break;
        }
        return lines.length===1&&lines[0].width>0;
      });
      expect(fits,`Full label fits on a single line: ${label}`).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if(name==="My Token"){
        await expect(page.getByRole("heading",{name:"Your appointments",exact:true})).toBeVisible();
        if(width===320)await page.screenshot({path:info.outputPath("Winterfell-Mobile-Tabs-320.png"),animations:"disabled"});
      }
    }
  });
}
