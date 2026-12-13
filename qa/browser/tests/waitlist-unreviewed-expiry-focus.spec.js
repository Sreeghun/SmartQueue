import { expect, test } from "@playwright/test";

const session = { session_id: "sample-offer-session", user_id: "sample-user",
  expires_at: "2030-01-08T16:00:00Z", can_use_operations: false, can_use_queue: false };
const offer = { id: "sample-offer", slot_id: "sample-slot", service_id: "sample-service",
  business: "Sample Studio", service: "Sample consultation", branch_name: "Sample branch",
  starts_at: "2030-01-08T12:00:00Z", expires_at: "2030-01-08T10:03:00Z",
  timezone: "Asia/Kolkata", status: "offered", version: 1 };

test.use({ reducedMotion: "reduce" });

for(const [width,zoom,action] of [[320,200,"Review offer"],[390,175,"Decline offer"],[390,175,"outside"],[390,175,"other offer"]])test(`unreviewed offer expiry preserves keyboard reachability from ${action} at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.clock.install({time:new Date("2030-01-08T10:00:00Z")});
  const writes=[];
  const second={...offer,id:"later-offer",slot_id:"later-slot",business:"Later sample studio",expires_at:"2030-01-08T10:08:00Z"};
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:session});
    if(path.endsWith("/appointment-waitlist/offers"))return route.fulfill({json:{items:action==="other offer"?[offer,second]:[offer]}});
    if(path.includes("appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  try{
    await page.goto("/book");
    const panel=page.getByRole("region",{name:"Waitlist offers"});
    await panel.getByRole("button",{name:"See appointment offers"}).press("Enter");
    const row=item=>panel.getByRole("article").filter({has:page.getByRole("heading",{name:item.business+" / "+item.service,exact:true})});
    const card=row(action==="other offer"?second:offer);
    await expect(card.getByRole("button",{name:"Review offer",exact:true})).toBeVisible();
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
    const search=page.getByRole("textbox",{name:"Search businesses and categories"});
    const focused=action==="outside"?search:card.getByRole("button",{name:action==="other offer"?"Review offer":action,exact:true});
    await focused.focus();
    await expect(focused).toBeFocused();
    await expect(panel.getByRole("button",{name:"Confirm and book"})).toHaveCount(0);
    const remaining=Date.parse(offer.expires_at)-await page.evaluate(()=>Date.now());
    expect(remaining).toBeGreaterThan(0);
    await page.clock.fastForward(remaining+200);
    await expect(panel.getByText("Expired",{exact:true})).toBeVisible();
    await expect(row(offer).getByRole("button")).toHaveCount(0);
    await expect(panel.getByRole("button",{name:"Confirm and book"})).toHaveCount(0);
    const refresh=panel.getByRole("button",{name:"Refresh offers"});
    await expect(action==="outside"?search:action==="other offer"?focused:refresh).toBeFocused({timeout:1600});
    await refresh.scrollIntoViewIfNeeded();
    expect(await refresh.evaluate(node=>{
      const r=node.getBoundingClientRect();
      return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })).toBe(true);
    expect(writes).toEqual([]);
  }finally{await page.unrouteAll({behavior:"wait"});}
});
