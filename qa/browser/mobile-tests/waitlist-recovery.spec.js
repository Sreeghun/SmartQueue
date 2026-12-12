import {expect,test} from "@playwright/test";

const id="ab123456-1234-4234-8234-123456789abc", serviceId="cd123456-1234-4234-8234-123456789abc";
const option={service_id:serviceId,business:"Synthetic Studio",service:"Consultation",timezone:"UTC"};
const entry={...option,id,day:"2027-01-02",status:"waiting",version:1};
const endpoint="/api/v1/appointment-waitlist";
const account={access_token:"waitlist-profile-fixture",user_id:"sample-user",expires_at:"2027-01-03T10:00:00Z"};
async function setup(page,respond,respondOptions=()=>({json:{items:[option]}}),mutate=()=>({status:503,json:{detail:"Synthetic write failure"}})){
  await page.clock.setFixedTime(new Date("2027-01-02T10:00:00Z"));
  let reads=0,optionsReads=0;const writes=[];
  await page.route("**/api/v1/**", async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:account});
    if(path===endpoint+"/options")return route.fulfill(await respondOptions(++optionsReads));
    if(path===endpoint&&req.method()==="GET"){
      expect(req.headers().authorization).toBe("Bearer "+account.access_token);
      return route.fulfill(await respond(++reads));
    }
    if(path.startsWith(endpoint+"/")&&req.method()!=="GET"||path===endpoint&&req.method()==="POST"){
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await mutate(req));
    }
    if(path.includes("/schedule/")||path.endsWith("/account/favorites"))return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("example@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Explore"}).click();
  await page.getByRole("button",{name:"Open appointment waitlist",exact:true}).press("Enter");
  await expect(page.getByRole("button",{name:"Hide appointment waitlist",exact:true})).toBeVisible();
  return {reads:()=>reads,optionsReads:()=>optionsReads,writes};
}

test.use({reducedMotion:"reduce"});

test("320px malformed waitlist is unavailable rather than empty and retries once with stable focus", async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const pending=new Promise(resolve=>{release=resolve;});
  const fixture=await setup(page,n=>n===1?{json:{items:[null],next_after:null}}:pending);
  const reload=page.getByRole("button",{name:"Reload waitlist",exact:true});
  await expect(reload).toBeVisible();
  await expect(page.getByText("No waitlist entries yet.")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Join waitlist",exact:true})).toHaveCount(0);
  await reload.focus();
  expect((await reload.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Appointment waitlist",{exact:true}).evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-waitlist-recovery.png"),animations:"disabled"});
  try{
    await page.keyboard.press("Enter");
    await expect(reload).toBeFocused();
    await expect(reload).toHaveAttribute("aria-busy","true");
    await page.keyboard.press("Enter");
    await expect.poll(fixture.reads).toBe(2);
  }finally{release({json:{items:[],next_after:null}});}
  await expect(page.getByText("No waitlist entries yet.")).toBeVisible();
  await expect(reload).toBeFocused();
  expect(fixture.writes).toEqual([]);
});

test("390px unconfirmed cancellation stays read-only until verified reload; selection is preserved",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const fixture=await setup(page,n=>({json:{items:[n===1?entry:{...entry,status:"cancelled",version:2}],next_after:null}}));
  const service=page.getByRole("button",{name:"Synthetic Studio / Consultation",exact:true});
  await service.click();
  await page.getByRole("button",{name:"2 Jan 2027",exact:true}).click();
  const cancel=page.getByRole("button",{name:/Cancel waitlist entry for Consultation/});
  await cancel.click();
  await page.getByRole("button",{name:"Confirm waitlist cancellation",exact:true}).click();
  await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
  await expect(cancel).toBeDisabled();
  await expect(page.getByRole("button",{name:"Join waitlist",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Reload waitlist",exact:true}).click();
  await expect(page.getByText(/2 Jan 2027 · Cancelled/)).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Join waitlist",exact:true})).toBeEnabled();
  expect(fixture.writes).toEqual([{method:"PATCH",body:{expected_version:1}}]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

for(const width of [320,390])test("Reviewing a waitlist cancellation keeps keyboard focus and does not write at "+width,async({page})=>{
  await page.setViewportSize({width,height:800});
  const fixture=await setup(page,()=>({json:{items:[entry],next_after:null}}));
  const cancel=page.getByRole("button",{name:/Cancel waitlist entry for Consultation/});
  const keep=page.getByRole("button",{name:"Keep waitlist entry",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm waitlist cancellation",exact:true});
  await expect(cancel).toBeVisible();
  await page.addStyleTag({content:'[role="button"] > * {font-size:26px!important;line-height:1.35!important}'});
  await cancel.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toBeFocused();
  await expect(page.getByText(/Consultation on 2 Jan 2027\?/)).toBeVisible();
  await expect(page.getByText(/Existing appointments are not cancelled/)).toBeVisible();
  for(const control of [keep,confirm]){
    const box=await control.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  }
  expect(fixture.writes).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  await expect(confirm).toHaveCount(0);
  expect(fixture.writes).toEqual([]);
});

for(const width of [320,390])test(`Customer can explicitly recheck a verified empty service list at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:790});
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const newOption={...option,business:"Synthetic Community Wellness and Appointment Centre",service:"Long appointment consultation"};
  const fixture=await setup(page,()=>({json:{items:[entry],next_after:null}}),
    n=>n===1?{json:{items:[]}}:pending);
  const reload=page.getByRole("button",{name:"Reload waitlist",exact:true});
  const empty=page.getByText(/No services are accepting waitlist entries right now/);
  const existing=page.getByText(/2 Jan 2027 · Waiting/);
  const offered=page.getByRole("button",{name:newOption.business+" / "+newOption.service,exact:true});
  await expect(empty).toBeVisible();
  await expect(existing).toBeVisible();
  await expect(reload).toBeVisible();
  await page.addStyleTag({content:'[role="button"] > * {font-size:26px!important;line-height:1.35!important}'});
  await reload.focus();
  const box=await reload.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await reload.evaluate(node=>{
    const {x,y,width,height}=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(x+width/2,y+height/2));
  })).toBe(true);
  try{
    await page.keyboard.press("Enter");
    await expect(reload).toBeFocused();
    await expect(reload).toHaveAttribute("aria-busy","true");
    await expect(empty).toHaveCount(0);
    await expect(existing).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(fixture.optionsReads).toBe(2);
    await expect.poll(fixture.reads).toBe(2);
    expect(fixture.writes).toEqual([]);
  }finally{release({json:{items:[newOption]}});}
  await expect(offered).toBeVisible();
  await expect(empty).toHaveCount(0);
  await expect(existing).toBeVisible();
  await expect(reload).toBeFocused();
  await expect(page.getByRole("button",{name:"Join waitlist",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(fixture.optionsReads()).toBe(2);
  expect(fixture.reads()).toBe(2);
  expect(fixture.writes).toEqual([]);
});


for(const width of [320,390])test(`${width}px waitlist rejects a plausible 2xx receipt that cannot match the selected action`,async({page})=>{
  await page.setViewportSize({width,height:810});
  const joining=width===320;
  const previous=joining?{...entry,day:"2027-01-03"}:entry;
  const joined={...entry,id:"def12345-1234-4234-8234-123456789abc"};
  const cancelled={...entry,status:"cancelled",version:2};
  const fixture=await setup(page,n=>({json:{items:[previous,...(joining&&n>1?[joined]:[])]
    .map(row=>!joining&&n>1?cancelled:row)}}),undefined,()=>joining?
    {status:201,json:{...entry,id:previous.id.toUpperCase()}}:{status:200,json:{...cancelled,version:3}});
  await page.addStyleTag({content:'[role="button"] > [dir]{font-size:25px!important;line-height:1.35!important}'});
  const choose=page.getByRole("button",{name:"Synthetic Studio / Consultation",exact:true});
  await choose.press("Enter");
  await page.getByRole("button",{name:"2 Jan 2027",exact:true}).press("Enter");
  if(!joining)await page.getByRole("button",{name:/Cancel waitlist entry for Consultation/}).press("Enter");
  const action=page.getByRole("button",{name:joining?"Join waitlist":"Confirm waitlist cancellation",exact:true});
  const box=await action.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  await action.press("Enter");
  await expect(page.getByText(/The change was not confirmed/)).toBeVisible();
  await expect(page.getByText(/Added to the waitlist|Waitlist entry cancelled/)).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Join waitlist",exact:true})).toBeDisabled();
  expect(fixture.reads()).toBe(1);
  expect(fixture.writes).toHaveLength(1);

  await page.getByRole("button",{name:"Reload waitlist",exact:true}).press("Enter");
  await expect(page.getByText(joining?/2 Jan 2027 · Waiting/:/2 Jan 2027 · Cancelled/)).toBeVisible();
  await expect(page.getByText(/Added to the waitlist|Waitlist entry cancelled/)).toHaveCount(0);
  expect(fixture.reads()).toBe(2);
  expect(fixture.writes).toEqual(joining?[{method:"POST",body:{service_id:serviceId,day:"2027-01-02"}}]:
    [{method:"PATCH",body:{expected_version:1}}]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
