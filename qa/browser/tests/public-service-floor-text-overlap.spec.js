import {expect,test} from "@playwright/test";

const kioskKey="K".repeat(43),reference="T".repeat(43);
const token={token_number:51,business_date:"2026-12-10",reference};
const labels={
  te:{lang:"తెలుగు",get:"వాక్-ఇన్ టికెట్ పొందండి",done:"పూర్తయింది · తదుపరి సందర్శకుడు",link:"టికెట్ స్థితిని చూడండి",retry:"మళ్లీ తనిఖీ చేయండి"},
  hi:{lang:"हिन्दी",get:"वॉक-इन टिकट लें",done:"हो गया · अगला आगंतुक",link:"टिकट की स्थिति खोलें",retry:"फिर से जाँचें"},
};

async function textAndHits(locator){
  await expect(locator).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  return locator.evaluate(node=>{
    const r=node.getBoundingClientRect(),range=document.createRange();
    range.selectNodeContents(node);
    const lines=[...range.getClientRects()];
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return {target:r.width>=44&&r.height>=44,hit:!!hit&&node.contains(hit),withinViewport:r.left>=0&&r.right<=innerWidth+1,
      contained:lines.length>0&&lines.every(line=>line.left>=r.left-1&&line.right<=r.right+1&&line.top>=r.top-1&&line.bottom<=r.bottom+1)};
  });
}

test.use({reducedMotion:"reduce"});

for(const [width,height,zoom,locale] of [[320,790,200,"te"],[390,844,175,"hi"],[768,920,200,"te"],[1280,900,150,"hi"]]){
  test(`${width}px ${zoom}% service-floor text fits and keeps actions clickable in ${locale}`,async({page},info)=>{
    await page.setViewportSize({width,height});
    const {lang,get,done,link,retry}=labels[locale];
    let issues=0,statusReads=0;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),headers=await req.allHeaders();
      expect(headers.cookie).toBeUndefined();
      expect(headers.referer).toBeUndefined();
      if(url.pathname==="/api/v1/kiosk"){
        expect(req.method()).toBe("GET");
        return route.fulfill({json:{accepting_walk_ins:true}});
      }
      if(url.pathname==="/api/v1/kiosk/check-in"){
        expect(req.method()).toBe("POST");
        issues++;
        return route.fulfill({status:201,json:token});
      }
      expect(req.method()).toBe("GET");expect(url.search).toBe("");
      expect(url.pathname).toBe("/api/v1/ticket-status");
      statusReads++;
      return route.fulfill(statusReads===1?{status:503,json:{}}:{json:{token_number:51,business_date:token.business_date,status:"skipped"}});
    });
    await page.goto("/kiosk#"+kioskKey);
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const language=page.getByRole("button",{name:lang,exact:true});
    await language.focus();await page.keyboard.press("Enter");
    await expect(language).toHaveAttribute("aria-pressed","true");
    const issue=page.getByRole("button",{name:get,exact:true});
    expect(await textAndHits(issue)).toEqual({target:true,hit:true,withinViewport:true,contained:true});
    await issue.focus();await page.keyboard.press("Enter");
    const next=page.getByRole("button",{name:done,exact:true});
    await expect(page.getByText("WF-0051",{exact:true})).toBeVisible();
    await expect(page.getByRole("img",{name:/QR/})).toBeVisible();
    expect(await textAndHits(next)).toEqual({target:true,hit:true,withinViewport:true,contained:true});
    expect(await textAndHits(page.getByRole("link",{name:link,exact:true}))).toEqual({target:true,hit:true,withinViewport:true,contained:true});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(issues).toBe(1);
    await next.click();
    await expect(issue).toBeVisible();
    expect(issues).toBe(1);

    await page.goto("/ticket-status?lang="+locale+"#"+reference);
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const check=page.getByRole("button",{name:retry,exact:true});
    expect(await textAndHits(check)).toEqual({target:true,hit:true,withinViewport:true,contained:true});
    if(width===320)await page.getByRole("main").screenshot({path:info.outputPath("winterfell-public-ticket-retry-200.png"),animations:"disabled",style:"nextjs-portal{display:none}"});
    await check.focus();await page.keyboard.press("Enter");
    await expect(page.getByText("WF-0051",{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(issues).toBe(1);
  });
}
