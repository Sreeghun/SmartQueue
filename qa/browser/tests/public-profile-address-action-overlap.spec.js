import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff",name="North and Central Synthetic Consultation and Community Care Branch";
const address="42 Synthetic Avenue, Example Service and Consultation Complex, Example Street beside the Public Transit Stop, Synthetic District, Illustrative City";
const profile={id,name:"Sample Studio for Customer Access",category:"salon",description:"Synthetic public facts",locality:"Example neighborhood",
  timezone:"Asia/Kolkata",rating:null,rating_count:0};
const start="2026-12-10T19:30:00Z",end="2026-12-10T20:00:00Z",day="2026-12-11";
const branch={name,timezone:profile.timezone,next_appointment:start,public_address:address};
const slot={id:"slot",tenant_id:id,business:profile.name,category:profile.category,timezone:profile.timezone,branch_name:name,
  professional:"Sample professional",service:"Long consultation and preventative treatment discussion",specialty:"Styling",available:true,published:true,
  allocation:"appointment",duration_min:30,buffer_min:0,starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};

async function measureAction(locator){
  await expect(locator).toBeVisible();
  await locator.evaluate(node=>node.scrollIntoView({block:"center"}));
  return locator.evaluate(node=>{
    const rect=node.getBoundingClientRect(),range=document.createRange(),text=[...node.childNodes].find(child=>child.nodeType===Node.TEXT_NODE);
    range.selectNodeContents(node);
    const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
    const words=!!text&&[...text.textContent.matchAll(/\S+/g)].every(match=>{
      const word=document.createRange();word.setStart(text,match.index);word.setEnd(text,match.index+match[0].length);
      return word.getClientRects().length===1;
    });
    return {target:rect.width>=44&&rect.height>=44,hit:!!hit&&node.contains(hit),inViewport:rect.left>=0&&rect.right<=innerWidth+1,
      words,contained:[...range.getClientRects()].every(line=>line.left>=rect.left-1&&line.right<=rect.right+1&&line.top>=rect.top-1&&line.bottom<=rect.bottom+1)};
  });
}

test.use({reducedMotion:"reduce"});

for(const [width,height,zoom] of [[320,790,200],[390,844,175],[768,900,200],[1280,900,150]]){
  test(`${width}px ${zoom}% published address and next-appointment actions fit without changing branch context`,async({page},info)=>{
    await page.clock.setFixedTime(new Date("2026-12-10T16:00:00Z"));
    await page.setViewportSize({width,height});
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname;
      if(req.method()!=="GET")writes.push(path);
      if(path.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
      expect(req.headers().authorization).toBeUndefined();
      if(path.endsWith("/profile"))return route.fulfill({json:profile});
      if(path.endsWith("/branches"))return route.fulfill({json:[branch]});
      if(path.endsWith("/schedule/catalog"))return route.fulfill({json:[slot]});
      return route.fulfill({status:404,json:{}});
    });
    await page.addInitScript(()=>{window.mapOpens=[];window.open=(...args)=>{window.mapOpens.push(args);return null;};});
    await page.goto("/business/"+id+"/branches/"+Buffer.from(name).toString("hex"));
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
    const directions=page.getByRole("button",{name:"Search in Google Maps",exact:true});
    const booking=page.getByRole("link",{name:"Go to appointment booking",exact:true});
    const reachable={target:true,hit:true,inViewport:true,words:true,contained:true};
    const shellNav=page.getByRole("banner");
    const brand=shellNav.getByRole("link",{name:/WINTERFELL.*BOOKING/});
    const theme=shellNav.getByRole("button",{name:"Use light mode",exact:true});
    expect(await measureAction(brand)).toEqual(reachable);
    expect(await measureAction(theme)).toMatchObject({target:true,hit:true,inViewport:true});
    await theme.focus();await page.keyboard.press("Enter");
    const useDark=shellNav.getByRole("button",{name:"Use dark mode",exact:true});
    await expect(useDark).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(theme).toBeFocused();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await measureAction(directions)).toEqual(reachable);
    const scopedAddress=page.getByText(address,{exact:true});
    await expect(scopedAddress).toBeVisible();
    expect(await scopedAddress.evaluate(node=>{
      const r=node.closest("section").getBoundingClientRect(),range=document.createRange();
      range.selectNodeContents(node);
      const rows=[...range.getClientRects()];
      return rows.every(line=>line.left>=r.left&&line.right<=r.right+1);
    })).toBe(true);
    await directions.focus();await expect(directions).toBeFocused();
    if(width===320)await page.screenshot({path:info.outputPath("winterfell-branch-directions-200.png"),animations:"disabled",style:"nextjs-portal{display:none}"});
    expect(await page.evaluate(()=>window.mapOpens)).toEqual([]);
    await page.keyboard.press("Enter");
    const [map]=await page.evaluate(()=>window.mapOpens);
    const [url,target,features]=map;
    const maps=new URL(url);
    expect(maps.origin+maps.pathname).toBe("https://www.google.com/maps/search/");
    expect([...maps.searchParams]).toEqual([["api","1"],["query",address]]);
    expect([target,features]).toEqual(["_blank","noopener,noreferrer"]);
    expect(await measureAction(booking)).toEqual(reachable);
    const query=new URLSearchParams({business:id,day,branch:name});
    await expect(booking).toHaveAttribute("href","/book?"+query+"#discover");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await booking.focus();await page.keyboard.press("Enter");
    const sheet=page.getByRole("dialog",{name:"Book your visit"});
    await expect(sheet.getByLabel("Jump to date")).toHaveValue(day);
    await expect(sheet.getByRole("button",{name:/Sample professional.*Long consultation/})).toHaveAttribute("aria-pressed","false");
    expect(writes).toEqual([]);
  });
}
