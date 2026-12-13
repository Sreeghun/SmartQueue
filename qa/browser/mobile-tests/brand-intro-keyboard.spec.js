import {expect,test} from "@playwright/test";

for(const width of [320,390])test(`${width}px the first-open intro offers a reachable keyboard exit and returns focus`,async({page})=>{
  await page.setViewportSize({width,height:810});
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.clock.install();
  await page.route("**/api/v1/**",route=>route.fulfill({json:[]}));
  await page.goto("/");
  const dialog=page.getByRole("dialog",{name:"WINTERFELL intro",exact:true});
  const skip=dialog.getByRole("button",{name:"Skip intro",exact:true});
  await expect(skip).toBeFocused();
  await page.addStyleTag({content:'[role="dialog"] [role="button"] > [dir]{font-size:26px!important;line-height:1.35!important}'});
  const box=await skip.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width);
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(skip).toBeFocused();
  await page.keyboard.press(width===320?"Escape":"Enter");
  await expect(dialog).toHaveCount(0);
  const home=page.getByRole("tab",{name:"Home",exact:true});
  await expect(home).toBeFocused();
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await expect(page.getByRole("tab",{name:"Explore",exact:true})).toHaveAttribute("aria-selected","true");
  await page.reload();
  await expect(home).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("reduced motion avoids showing or focusing the first-open intro",async({page})=>{
  await page.setViewportSize({width:320,height:790});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.route("**/api/v1/**",route=>route.fulfill({json:[]}));
  await page.goto("/");
  await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
  await expect(page.getByRole("tab",{name:"Explore",exact:true})).toHaveAttribute("aria-selected","true");
  await expect(page.getByRole("button",{name:"Skip intro"})).toHaveCount(0);
});
