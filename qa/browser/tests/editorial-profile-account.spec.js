import {expect,test} from "@playwright/test";

test.use({viewport:{width:320,height:760},reducedMotion:"reduce"});

test("editorial public profile and account keep their controls available at narrow widths",async({page})=>{
  const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:{
    id,name:"Synthetic booking studio",category:"salon",description:"Appointments only.",
    locality:"Sample neighborhood",timezone:"Asia/Kolkata",rating:null,rating_count:0,
  }}));
  await page.route("**/api/v1/schedule/catalog?*",route=>route.fulfill({json:[]}));
  await page.route(`**/api/v1/businesses/${id}/branches*`,route=>route.fulfill({json:[]}));
  await page.goto(`/business/${id}`);
  const heading=page.getByRole("heading",{name:"Synthetic booking studio"});
  await expect(heading).toHaveCSS("font-family",/Georgia/);
  await expect(heading.locator("../..")).toHaveCSS("animation-name","none");
  await page.getByRole("button",{name:"Use light mode"}).click();
  await expect(page.locator("[data-theme=light]")).toHaveCount(1);
  await expect(page.getByRole("link",{name:"Back to discovery"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.goto("/account");
  const accountTitle=page.getByRole("heading",{name:"Identity & access"});
  await expect(accountTitle).toHaveCSS("font-family",/Georgia/);
  await expect(accountTitle.locator("..")).toHaveCSS("animation-name","none");
  await expect(page.getByRole("link",{name:"Customer view"})).toHaveAttribute("href","/book");
  await expect(page.getByRole("button",{name:/request code/i})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
