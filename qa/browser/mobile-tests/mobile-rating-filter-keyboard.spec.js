import {expect,test} from "@playwright/test";

const labels=["Any rating","3 stars and up","4 stars and up","5 stars"];
test.use({hasTouch:true,reducedMotion:"reduce"});

for(const width of [320,390]){
  test(`${width}px Explore rating filter operates without a pointer or overflow`,async({page},info)=>{
    await page.setViewportSize({width,height:790});
    const reads=[],writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(), url=new URL(req.url());
      if(req.method()!=="GET")writes.push(url.pathname);
      if(url.pathname.endsWith("/schedule/catalog")){
        reads.push(url.searchParams.get("min_rating"));
        return route.fulfill({json:[]});
      }
      return route.fulfill({status:404,json:{}});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.addStyleTag({content:"html{zoom:1.25}"});
    const group=page.getByRole("radiogroup",{name:"Minimum business rating"});
    const options=labels.map(name=>group.getByRole("radio",{name,exact:true}));
    const selected=async index=>{
      for(let i=0;i<options.length;i++){
        await expect(options[i]).toHaveAttribute("aria-checked",String(i===index));
        await expect(options[i]).toHaveAttribute("tabindex",i===index?"0":"-1");
      }
    };
    await selected(0);
    await options[0].focus();
    await page.keyboard.press("ArrowRight");
    await selected(1);
    await expect(options[1]).toBeFocused();
    await expect.poll(()=>reads.at(-1)).toBe("3");
    await page.keyboard.press("End");
    await selected(3);
    await expect(options[3]).toBeFocused();
    await expect.poll(()=>reads.at(-1)).toBe("5");
    await page.keyboard.press("ArrowDown");
    await selected(0);
    await expect(options[0]).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await selected(3);
    await page.keyboard.press("Home");
    await selected(0);
    await options[2].tap();
    await selected(2);
    await expect.poll(()=>reads.at(-1)).toBe("4");
    await group.evaluate(node=>node.scrollIntoView({block:"center"}));
    for(const option of options){
      const rect=await option.boundingBox();
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x+rect.width).toBeLessThanOrEqual(width+1);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    expect(writes).toEqual([]);
    if(width===390)await page.screenshot({path:info.outputPath("winterfell-mobile-rating-filter.png"),animations:"disabled"});
  });
}
