import { expect, test } from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const path=`/business/${id}`;
const profile={id,name:"Synthetic profile studio",category:"salon",description:"Appointments only.",locality:"Business-listed locality",timezone:"Asia/Kolkata",rating:4.5,rating_count:2};
const slot={id:"published-visit",tenant_id:id,allocation:"appointment",available:true,starts_at:"2099-01-03T04:30:00Z",service:"Published service",professional:"Published specialist",branch_name:"Listed branch",timezone:"Asia/Kolkata"};

test.use({reducedMotion:"reduce",viewport:{width:390,height:844}});

test("shows a public business and only its own bookable times",async ({page})=>{
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:profile}));
  await page.route("**/api/v1/schedule/catalog?*",async route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get("tenant_id")).toBe(id);
    expect(route.request().headers()["x-winterfell-session"]).toBeUndefined();
    await route.fulfill({json:[slot,{...slot,id:"other",tenant_id:"other",service:"Wrong business"},{...slot,id:"walk",allocation:"walk_in",service:"Walk in"}]});
  });
  await page.goto(path);
  await expect(page.getByRole("heading",{name:profile.name})).toBeVisible();
  await expect(page.getByText("4.5 out of 5 from 2 verified ratings")).toBeVisible();
  await expect(page.getByText("Business-listed locality")).toBeVisible();
  await expect(page.getByText("Illustration · salon",{exact:true})).toBeVisible();
  await expect.poll(()=>page.locator(".wf-editorial-art img").evaluate(img=>img.complete&&img.naturalWidth>0)).toBe(true);
  await expect(page.getByText("Published service")).toBeVisible();
  await expect(page.getByText("Wrong business")).toHaveCount(0);
  await expect(page.getByText("Walk in",{exact:true})).toHaveCount(0);
  await expect(page.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  await page.getByRole("button",{name:"Use light mode"}).click();
  await expect(page.locator("[data-theme=light]")).toHaveCount(1);
});

test("profile and availability retries do not hide errors or expose stale data",async ({page})=>{
  let profileAvailable=false,appointmentsAvailable=false;
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>!profileAvailable
    ?route.fulfill({status:503,json:{}})
    :route.fulfill({json:{...profile,description:"",rating:null,rating_count:0}}));
  await page.route("**/api/v1/schedule/catalog?*",route=>!appointmentsAvailable
    ?route.fulfill({status:503,json:{}})
    :route.fulfill({json:[]}));
  await page.goto(path);
  await expect(page.getByRole("alert").filter({hasText:"Could not load this business right now."})).toBeVisible();
  profileAvailable=true;
  await page.getByRole("button",{name:"Retry profile"}).click();
  await expect(page.getByText("No verified ratings yet.")).toBeVisible();
  await expect(page.getByRole("alert").filter({hasText:"Appointment availability is temporarily unavailable."})).toBeVisible();
  appointmentsAvailable=true;
  await page.getByRole("button",{name:"Retry availability"}).click();
  await expect(page.getByRole("status").filter({hasText:"No available appointments are currently published."})).toBeVisible();
});

test("opens isolated public professional and eligible branch detail pages",async ({page})=>{
  const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:profile}));
  await page.route(`**/api/v1/businesses/${id}/branches*`,route=>{
    const name=new URL(route.request().url()).searchParams.get("name");
    return route.fulfill({json:name&&name!=="Listed branch"?[]:[
      {name:"Listed branch",timezone:"Asia/Kolkata",next_appointment:slot.starts_at},
    ]});
  });
  await page.route("**/api/v1/schedule/catalog?*",route=>route.fulfill({json:[
    {...slot,professional_id:professional,specialty:"Synthetic specialty",published:true},
    {...slot,id:"foreign",tenant_id:"other",professional_id:professional,professional:"Other tenant",published:true},
  ]}));
  await page.goto(path);
  await expect(page.getByText("Services: Published service")).toBeVisible();
  await expect(page.getByRole("navigation",{name:"Public business branches"}).getByText("Next published appointment")).toBeVisible();
  await page.getByRole("link",{name:"Published specialist",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Published specialist",exact:true})).toBeVisible();
  await expect(page.getByText("Synthetic specialty")).toBeVisible();
  await expect(page.getByText("Other tenant")).toHaveCount(0);
  await page.getByRole("link",{name:"Back to business profile"}).click();
  await page.getByRole("link",{name:"Listed branch",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Listed branch",exact:true})).toBeVisible();
  await expect(page.getByText("Branch timezone: Asia/Kolkata",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Professionals and services at this branch"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Browse other appointments"})).toHaveAttribute("href","/book#discover");
  await page.goto(path+"/branches/4f6c64206c6f636174696f6e");
  await expect(page.getByRole("heading",{name:"Branch not currently listed"})).toBeVisible();
});

test("global skip reaches the public profile and preview labels business-local times",async ({page})=>{
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:profile}));
  await page.route(`**/api/v1/businesses/${id}/branches*`,route=>route.fulfill({json:[]}));
  await page.route("**/api/v1/schedule/catalog?*",route=>route.fulfill({json:[slot]}));
  await page.goto(path);
  await expect(page.getByRole("heading",{name:profile.name})).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link",{name:"Skip to main content"})).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  const preview=page.getByRole("region",{name:"Upcoming published times"});
  await expect(preview.getByText("Asia/Kolkata",{exact:true})).toBeVisible();
  await expect(preview.getByText("Published specialist · Listed branch")).toBeVisible();
  await expect(preview.getByText("Showing 1 of 1 available time in this preview.")).toBeVisible();
  await expect(page.getByText("No branch appointments are currently listed.")).toBeVisible();
  if(process.env.WINTERFELL_PROFILE_SCREENSHOT)await page.getByRole("main").screenshot({path:process.env.WINTERFELL_PROFILE_SCREENSHOT,animations:"disabled"});
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
});


test("expired availability is removed and can be refreshed",async({page})=>{
  await page.clock.install();
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:profile}));
  await page.route(`**/api/v1/businesses/${id}/branches*`,route=>route.fulfill({json:[]}));
  await page.route("**/api/v1/schedule/catalog?*",route=>route.fulfill({json:[{...slot,published:true}]}));
  await page.goto(path);const preview=page.getByRole("region",{name:"Upcoming published times"});
  await expect(preview.getByText("Published service",{exact:true})).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(preview.getByText(/Availability preview expired/)).toBeVisible();
  await expect(preview.getByText("Published service",{exact:true})).toHaveCount(0);
  await preview.getByRole("button",{name:"Refresh availability"}).click();
  await expect(preview.getByText("Published service",{exact:true})).toBeVisible();
});

for(const width of [320,390,1280])test(`failed category art keeps the business profile usable at ${width}px`,async ({page},info)=>{
  await page.setViewportSize({width,height:850});
  await page.route("**/api/v1/auth/web/session",route=>route.fulfill({status:401,json:{}}));
  await page.route(`**/api/v1/businesses/${id}/profile`,route=>route.fulfill({json:profile}));
  await page.route(`**/api/v1/businesses/${id}/branches*`,route=>route.fulfill({json:[]}));
  await page.route("**/api/v1/schedule/catalog?*",route=>route.fulfill({json:[slot]}));
  let assetReads=0;
  await page.route("**/_next/static/media/wf-salon-illustration.*.jpg",route=>{
    assetReads++;
    return route.abort("failed");
  });
  await page.goto(path);
  await page.addStyleTag({content:"html {font-size:150%!important}"});
  const placeholder=page.getByText("Illustration unavailable",{exact:true});
  await expect(placeholder).toBeVisible();
  await expect(page.getByText("Illustration · salon",{exact:true})).toHaveCount(0);
  await expect(page.locator(".wf-editorial-art img")).toHaveCount(0);
  await expect(page.getByRole("heading",{name:profile.name})).toBeVisible();
  const booking=page.getByRole("link",{name:"Browse other appointments"});
  await booking.focus();
  await expect(booking).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const [textBox, artBox]=await Promise.all([placeholder.boundingBox(),page.locator(".wf-editorial-art").boundingBox()]);
  expect(textBox.x>=artBox.x&&textBox.y>=artBox.y&&textBox.x+textBox.width<=artBox.x+artBox.width&&
    textBox.y+textBox.height<=artBox.y+artBox.height).toBe(true);
  expect(assetReads).toBe(1);
  if(width===390)await placeholder.locator("../..").screenshot({path:info.outputPath("business-illustration-fallback-synthetic.png"),animations:"disabled"});
});
