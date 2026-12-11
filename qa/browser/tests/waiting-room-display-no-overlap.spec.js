import {expect,test} from "@playwright/test";

const key="a".repeat(43),otherKey="b".repeat(43),thirdKey="c".repeat(43);
const number=2147483647;
for(const [width,percentage] of [[320,200],[390,150],[768,200],[1920,150]]){
  test("token-only waiting room keeps long public identifiers legible at "+width+" and "+percentage+" percent",async({page},info)=>{
    await page.setViewportSize({width,height:width===1920?1080:800});
    await page.emulateMedia({reducedMotion:"no-preference"});
    await page.route("**/api/v1/waiting-room",async route=>{
      const req=route.request();
      expect(req.method()).toBe("GET");
      expect(req.headers().cookie).toBeUndefined();
      if(req.headers().authorization==="Display "+otherKey)return route.fulfill({status:503,json:{}});
      if(req.headers().authorization==="Display "+thirdKey)return route.fulfill({json:{tokens:[]}});
      expect(req.headers().authorization).toBe("Display "+key);
      return route.fulfill({json:{tokens:[
        {token_number:number,counter:"Counter "+number,state:"Called again",customer_name:"Private fixture name"},
        {token_number:42,counter:"Counter 4",state:"Serving"},
      ]}});
    });
    await page.goto("/waiting-room#"+key);
    await page.addStyleTag({content:"html{font-size:"+percentage+"%!important}"});
    const main=page.getByRole("main"),status=page.getByRole("status");
    const card=page.locator(".wf-display-ticket").filter({hasText:"WF-"+number});
    await expect(card).toBeVisible();
    await expect(status).toHaveText("Live queue display");
    await expect(main.getByText("Private fixture name")).toHaveCount(0);
    const snapshot=await card.evaluate((node,number)=>{
      const parent=node.getBoundingClientRect(),token=node.querySelector("strong"),counter=node.querySelector("span:nth-of-type(2)");
      function range(element,value){
        const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT);
        const lines=new Set();
        let child;
        while(child=walker.nextNode()){
          const start=value?child.textContent.indexOf(value):0;
          if(start<0)continue;
          const range=document.createRange();range.setStart(child,start);range.setEnd(child,value?start+value.length:child.length);
          for(const rect of range.getClientRects())if(rect.width>0)lines.add(rect.top);
        }
        return lines.size;
      }
      return {
        tokenDigitsLines:range(token,String(number)),
        counterDigitsLines:range(counter,String(number)),
        inside:[token,counter].every(element=>{const rect=element.getBoundingClientRect();
          return rect.left>=parent.left-1&&rect.right<=parent.right+1;}),
      };
    },number);
    expect(snapshot).toEqual({tokenDigitsLines:1,counterDigitsLines:1,inside:true});
    await expect(card).toHaveCSS("animation-name","none");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("waiting-room-"+width+".png"),animations:"disabled"});
    await page.evaluate(key=>{location.hash=key;},otherKey);
    await expect(status).toContainText("Connection interrupted");
    await expect(card).toHaveCount(0);
    await expect(main.getByText("Token information is hidden until the connection is restored.")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.evaluate(key=>{location.hash=key;},thirdKey);
    await expect(status).toHaveText("No tokens called yet.");
    await expect(card).toHaveCount(0);
    await expect(main.getByText("Please wait for your token to be called.")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  });
}
