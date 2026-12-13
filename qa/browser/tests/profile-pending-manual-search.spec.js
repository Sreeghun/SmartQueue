import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const name="Synthetic Profile Studio";
const profile={id:business,name,category:"salon",description:"Synthetic profile",locality:"Fixture locality",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const start="2030-01-08T10:00:00Z",finish="2030-01-08T10:30:00Z",day="2030-01-08";
const slot={id:"sample-slot",tenant_id:business,business:name,category:"salon",timezone:profile.timezone,
  service_id:"sample-service",service:"Sample consultation",professional:"Sample stylist",specialty:"Styling",
  starts_at:start,ends_at:finish,estimated_start:start,estimated_finish:finish,upper_finish:finish,
  duration_min:30,buffer_min:0,allocation:"appointment",available:true,published:true};

for(const [width,zoom,gone,moveAgain] of [[320,200,false,false],[390,175,false,false],[390,175,true,false],[390,175,false,true]])test(`delayed profile booking does not interrupt an active search at ${width}px${gone?" when the linked slot is no longer available":moveAgain?" after resuming search during recheck":""}`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.setFixedTime(new Date("2030-01-07T09:00:00Z"));
  let release,finished;
  const held=new Promise(r=>{release=r;});
  const done=new Promise(r=>{finished=r;});
  let contextualReads=0,releaseSecond;
  const secondHeld=new Promise(r=>{releaseSecond=r;});
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=="GET"){writes.push(req.method());return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(url.pathname.endsWith("/profile"))return route.fulfill({json:profile});
    if(url.pathname.endsWith("/schedule/catalog")){
      if(url.searchParams.has("day")&&++contextualReads===1){
        expect(url.searchParams.get("tenant_id")).toBe(business);
        expect(url.searchParams.get("day")).toBe(day);
        await held;
        try{await route.fulfill({json:[slot]});}catch{/* Browser can abort an abandoned request. */}
        finally{finished();}
        return;
      }
      if(url.searchParams.has("day")){
        expect(url.searchParams.get("tenant_id")).toBe(business);
        expect(url.searchParams.get("day")).toBe(day);
        if(moveAgain&&contextualReads===2)await secondHeld;
        if(gone)return route.fulfill({json:[]});
      }
      return route.fulfill({json:[slot]});
    }
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/business/"+business);
    const booking=page.getByRole("link",{name:"Go to appointment booking",exact:true});
    await booking.press("Enter");
    await expect(page.getByText("Checking fresh profile availability…")).toBeVisible();
    const search=page.getByRole("textbox",{name:"Search businesses and categories"});
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    await search.focus();
    await page.keyboard.type("Synthetic");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("Synthetic");
    await expect.poll(()=>contextualReads).toBe(1);
    release();
    await done;
    await expect(page.getByText("Checking fresh profile availability…")).toHaveCount(0);
    await expect(page.getByRole("dialog",{name:"Book your visit"})).toBeHidden({timeout:1600});
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("Synthetic");
    const open=page.getByRole("button",{name:"Open linked availability",exact:true});
    const modal=page.getByRole("dialog",{name:"Book your visit"});
    await expect(open).toBeVisible();
    await open.scrollIntoViewIfNeeded();
    expect(await open.evaluate(node=>{const r=node.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));})).toBe(true);
    await open.press("Enter");
    await expect.poll(()=>contextualReads).toBeGreaterThanOrEqual(2);
    if(moveAgain){
      await search.focus();
      await expect(search).toBeFocused();
      releaseSecond();
      await expect(page.getByText("Checking fresh profile availability…")).toHaveCount(0);
      await expect(modal).toBeHidden();
      await expect(search).toBeFocused();
      await open.press("Enter");
      await expect.poll(()=>contextualReads).toBeGreaterThanOrEqual(3);
    }
    if(gone){
      await expect(page.getByText(/profile availability link is invalid, expired or no longer available/)).toBeVisible();
      await expect(modal).toBeHidden();
    }else{
      await expect(modal).toBeVisible();
      await expect(modal.getByLabel("Jump to date")).toHaveValue(day);
      await expect(modal.getByRole("button",{name:/Sample stylist.*Sample consultation/})).toHaveAttribute("aria-pressed","false");
      await expect(modal.getByRole("button",{name:"Confirm appointment"})).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      await expect(open).toBeFocused();
    }
    await expect(search).toHaveValue("Synthetic");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  }finally{release();releaseSecond();await page.unrouteAll({behavior:"wait"});}
});
