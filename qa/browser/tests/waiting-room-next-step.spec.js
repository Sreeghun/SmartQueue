import {expect,test} from "@playwright/test";

for(const [width,percentage] of [[320,200],[390,150],[1280,100]]){
  test("public next steps distinguish a recall from a hold at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:"reduce"});
    let recalled=false;
    await page.route("**/api/v1/waiting-room",route=>route.fulfill({json:{tokens:[
      {token_number:77,counter:"Counter 2",state:recalled?"Called again":"On hold",customer_name:"Private fixture"},
      {token_number:78,counter:"Counter 3",state:"Called"},
      {token_number:79,counter:"Counter 4",state:"Serving"},
    ]}}));
    await page.goto("/waiting-room#"+"a".repeat(43));
    await page.addStyleTag({content:"html{font-size:"+percentage+"%!important}"});
    const card=n=>page.getByRole("article").filter({hasText:"WF-00"+n});
    const hold=card(77),guide="Go to the counter shown.";
    await expect(hold.getByText("Stay seated until called again.")).toBeVisible();
    await expect(hold.getByText(guide)).toHaveCount(0);
    await expect(card(78).getByText(guide)).toBeVisible();
    await expect(card(79).getByText("Service is underway.")).toBeVisible();
    await expect(card(79).getByText(guide)).toHaveCount(0);
    await expect(page.getByText("Private fixture")).toHaveCount(0);
    await expect(hold).toHaveCSS("animation-name","none");
    const fits=()=>page.evaluate(()=>{
      const cards=[...document.querySelectorAll(".wf-display-ticket")];
      return document.documentElement.scrollWidth<=innerWidth&&cards.every(node=>{
        const bounds=node.getBoundingClientRect();
        return [...node.children].every(child=>{
          const range=document.createRange();range.selectNodeContents(child);
          return [...range.getClientRects()].every(rect=>rect.left>=bounds.left&&rect.right<=bounds.right);
        });
      });
    });
    expect(await fits()).toBe(true);
    await page.screenshot({path:info.outputPath("waiting-room-next-step.png"),fullPage:true,animations:"disabled"});
    await page.keyboard.press("Tab");
    const focused=await page.evaluate(()=>document.activeElement.tagName);
    recalled=true;
    await expect(hold.getByText("Called again",{exact:true})).toBeVisible({timeout:8000});
    await expect(hold.getByText(guide)).toBeVisible();
    await expect(hold.getByText("Stay seated until called again.")).toHaveCount(0);
    expect(await page.evaluate(()=>document.activeElement.tagName)).toBe(focused);
    expect(await fits()).toBe(true);
  });
}
