import {expect,test} from '@playwright/test';

for(const [width,zoom,stayOther] of [[320,200,false],[390,175,false],[390,175,true]])test(`booking version refresh clears only stale cancellation review at ${width}px${stayOther?" while another review owns focus":""}`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install({time:new Date("2030-01-08T10:00:00Z")});
  const writes=[];
  const visit=(token)=>({id:"visit-"+token,status:"confirmed",token_number:token,version:1,source:"self",risk:"none",deadline:null,
    slot:{id:"slot-"+token,tenant_id:"sample-studio",service_id:"service",business:"Sample Studio",service:"Long synthetic consultation and follow-up",
      professional:"Sample professional",timezone:"Asia/Kolkata",allocation:"appointment",starts_at:"2030-01-09T10:00:00Z",ends_at:"2030-01-09T10:30:00Z",
      estimated_start:"2030-01-09T10:00:00Z",estimated_finish:"2030-01-09T10:30:00Z",upper_finish:"2030-01-09T10:45:00Z"}});
  const first=visit(7),other=visit(8);
  let changed=false;
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=="GET"){writes.push(path);return route.fulfill({status:405,json:{}});}
    if(path.endsWith("/auth/web/session"))return route.fulfill({json:{session_id:"sample-session",user_id:"sample-user",
      expires_at:"2030-01-10T12:00:00Z",can_use_operations:false,can_use_queue:false}});
    if(path.endsWith("/schedule/bookings"))return route.fulfill({json:[changed?{...first,version:2}:first,other]});
    if(path.includes("appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  const history=page.locator("#my-bookings");
  const card=token=>history.getByRole("article").filter({has:page.getByText("WF-000"+token,{exact:true})});
  const cancel=token=>card(token).getByRole("button",{name:"Cancel booking",exact:true});
  const confirm=token=>card(token).getByRole("button",{name:"Confirm cancellation",exact:true});
  await cancel(7).press("Enter");
  await expect(confirm(7)).toBeVisible();
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+"px");
  if(stayOther)await cancel(8).press("Enter");
  const focused=confirm(stayOther?8:7);
  await focused.focus();
  await expect(focused).toBeFocused();
  changed=true;
  await page.clock.fastForward(20_100);
  await expect(confirm(7)).toHaveCount(0);
  await expect(cancel(7)).toBeEnabled();
  await expect(card(7).getByText("Confirmed",{exact:true})).toBeVisible();
  await expect(card(8).getByText("Confirmed",{exact:true})).toBeVisible();
  const refresh=history.getByRole("button",{name:"Refresh",exact:true});
  const expected=stayOther?focused:refresh;
  await expect(expected).toBeFocused({timeout:1600});
  await expected.scrollIntoViewIfNeeded();
  expect(await expected.evaluate(node=>{
    const r=node.getBoundingClientRect();
    return r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  })).toBe(true);
  expect(writes).toEqual([]);
});
