import { expect, test } from "@playwright/test";

for (const width of [320, 390]) test(`Home shows one plain-language error and retries at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:790});
  let reads=0;
  let release;
  const retryResponse=new Promise(resolve=>{ release=resolve; });
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    if(route.request().method()!=="GET")writes.push(route.request().method());
    if(!new URL(route.request().url()).pathname.endsWith("/schedule/catalog"))
      return route.fulfill({status:404,json:{}});
    reads++;
    if(reads===1)return route.fulfill({status:503,json:{detail:"internal test failure"}});
    await retryResponse;
    return route.fulfill({json:[]});
  });
  try {
    await page.goto("/");
    await page.addStyleTag({content:'[dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
    await expect(page.getByRole("alert")).toHaveText("Could not check appointment availability.");
    await expect(page.getByText(/EXPO_PUBLIC|Connection:|scheduling API|internal test failure/)).toHaveCount(0);
    await expect(page.getByText("No appointments to preview right now.",{exact:true})).toHaveCount(0);
    const retry=page.getByRole("button",{name:"Check appointment availability",exact:true});
    await retry.focus();
    await expect(retry).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Checking appointment availability.",{exact:true})).toBeVisible();
    release();
    await expect(page.getByText("No appointments to preview right now.",{exact:true})).toBeVisible();
    await expect(page.getByRole("heading",{name:"Discover your next visit",exact:true})).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(reads).toBe(2);
    expect(writes).toEqual([]);
  } finally { release(); }
});
