import {expect,test} from "@playwright/test";

const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"explore-card-preview",tenant_id:tenant,business:"Violet & Elm Studio",category:"salon",timezone:"UTC",
  service:"Signature haircut",professional:"Sample stylist",specialty:"Styling",starts_at:start,ends_at:end,
  estimated_start:start,estimated_finish:end,upper_finish:end,available:true,published:true,allocation:"appointment",
  duration_min:30,buffer_min:0,price_minor:45000,price_currency:"INR"};

async function loadExplore(page){
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00Z"));
  await page.route("**/api/v1/**",route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
    if(path.endsWith("/profile"))return route.fulfill({json:{...slot,id:tenant,name:slot.business,description:"Synthetic studio",
      locality:"Sample city",rating:null,rating_count:0}});
    return route.fulfill({status:401,json:{code:"AUTH_REQUIRED"}});
  });
  await page.goto("/book");
  const card=page.locator("#discover .wf-business");
  await expect(card.getByRole("heading",{name:slot.business})).toBeVisible();
  await card.locator(".wf-editorial-art img").evaluate(img=>img.decode());
  return card;
}
const transform=locator=>locator.evaluate(element=>getComputedStyle(element).transform);
async function coordinates(card){
  return card.evaluate(element=>Array.from(element.querySelectorAll(
    ".sq-result-body h3,.sq-result-body p:nth-of-type(2),.sq-primary,.sq-outline"
  ),node=>{
    const rect=node.getBoundingClientRect();
    return {x:rect.x+window.scrollX,y:rect.y+window.scrollY,width:rect.width,height:rect.height};
  }));
}

test("fine-pointer Explore hover tilts only the artwork and smoothly returns without moving CTA",async({page},info)=>{
  await page.setViewportSize({width:1220,height:900});
  await page.emulateMedia({reducedMotion:"no-preference"});
  const card=await loadExplore(page);
  const art=card.locator(".wf-editorial-art");
  const image=art.locator("img");
  const cta=card.getByRole("button",{name:"Explore availability"});
  await card.evaluate(element=>element.scrollIntoView({block:"center"}));
  await page.mouse.move(3,3);
  await expect.poll(()=>transform(image)).toBe("none");
  const before=await coordinates(card);
  const shadow=await card.evaluate(el=>getComputedStyle(el).boxShadow);
  await art.hover();
  await expect.poll(()=>transform(image)).toMatch(/^matrix3d\(/);
  await expect.poll(()=>card.evaluate(el=>getComputedStyle(el).boxShadow)).not.toBe(shadow);
  expect(await transform(card)).toBe("none");
  expect(await coordinates(card)).toEqual(before);
  await cta.hover();
  expect(await coordinates(card)).toEqual(before);
  await expect.poll(()=>transform(cta)).toBe("none");
  await art.hover();
  await page.waitForFunction(()=>{
    const node=document.querySelector("#discover .wf-business .wf-editorial-art img");
    return node&&node.getAnimations().length===0;
  });
  await card.screenshot({path:info.outputPath("winterfell-explore-card-hover.png"),animations:"allow",style:"nextjs-portal{display:none}"});
  await page.mouse.move(3,3);
  await expect.poll(()=>transform(image)).toBe("none");
  await expect.poll(()=>card.evaluate(el=>getComputedStyle(el).boxShadow)).toBe(shadow);
  expect(await coordinates(card)).toEqual(before);
  await cta.focus();
  await expect(cta).toBeFocused();
  expect(await transform(image)).toBe("none");
  await page.keyboard.press("Enter");
  const sheet=page.getByRole("dialog",{name:"Book your visit"});
  await expect(sheet).toBeVisible();
  await sheet.locator(".wf-editorial-art").hover();
  expect(await transform(sheet.locator(".wf-editorial-art img"))).toBe("none");
});

test("reduced motion leaves image and controls still under a real mouse hover",async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  const card=await loadExplore(page);
  const art=card.locator(".wf-editorial-art");
  const image=art.locator("img");
  await card.evaluate(element=>element.scrollIntoView({block:"center"}));
  const before=await coordinates(card);
  await art.hover();
  expect(await transform(image)).toBe("none");
  expect(await transform(card)).toBe("none");
  expect(await coordinates(card)).toEqual(before);
});

test.describe("touch",()=>{
  test.use({viewport:{width:320,height:790},hasTouch:true,isMobile:true,reducedMotion:"no-preference"});
  test("320px touch does not tilt or overflow, and tap opens the same booking sheet",async({page})=>{
    const card=await loadExplore(page);
    const art=card.locator(".wf-editorial-art");
    await art.tap();
    expect(await transform(art.locator("img"))).toBe("none");
    expect(await transform(card)).toBe("none");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await card.getByRole("button",{name:"Explore availability"}).tap();
    await expect(page.getByRole("dialog",{name:"Book your visit"})).toBeVisible();
  });
});
