import {expect,test} from "@playwright/test";

const start="2026-12-09T10:00:00Z",end="2026-12-09T10:30:00Z";
const session={session_id:"rating-fixture-session",user_id:"synthetic-customer",expires_at:"2026-12-11T10:00:00Z",
  can_use_operations:false,can_use_queue:false};
const booking={id:"synthetic-visit",token_number:42,status:"completed",source:"self",version:1,risk:"none",deadline:null,
  ahead:null,slot:{id:"synthetic-slot",tenant_id:"rating-fixture-studio",business:"Synthetic Studio",service:"Sample completed visit",
    professional:"Fixture professional",service_id:"synthetic-service",timezone:"UTC",allocation:"appointment",starts_at:start,
    ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end}};
const unfinished={...booking,id:"synthetic-upcoming",token_number:43,status:"confirmed",slot:{...booking.slot,service:"Sample incomplete visit"}};
const path="/api/v1/account/ratings/"+booking.id;
async function setup(page,respond,save){
  await page.clock.install({time:new Date("2026-12-10T10:00:00Z")});
  const writes=[],reads=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),target=new URL(req.url()).pathname;
    if(target==="/api/v1/auth/web/session")return route.fulfill({json:session});
    if(target==="/api/v1/schedule/bookings")return route.fulfill({json:[booking,unfinished]});
    if(target===path){
      const sessionRef=req.headers()["x-winterfell-session"];
      expect(sessionRef).toBe(session.session_id);
      if(req.method()==="GET"){
        reads.push(sessionRef);
        return route.fulfill(await respond(reads.length));
      }
      writes.push({method:req.method(),body:req.postDataJSON()});
      return route.fulfill(await save(writes.length));
    }
    if(target.startsWith("/api/v1/account/ratings/"))throw new Error("A non-completed visit must not request a rating");
    if(target==="/api/v1/appointment-waitlist")return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/book#my-bookings");
  const history=page.locator("#my-bookings"),card=history.getByRole("article").filter({hasText:booking.slot.service});
  await history.getByText("Past appointments (1)",{exact:true}).click();
  await expect(card.getByRole("heading",{name:booking.slot.service,exact:true})).toBeVisible();
  return {card,writes,reads,history};
}

test.use({reducedMotion:"reduce"});

test("320px invalid completed rating requires one keyboard-safe check before verified empty is editable",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  let release;const answer=new Promise(resolve=>{release=resolve;});
  const {card,history,reads,writes}=await setup(page,n=>n===1?{json:{stars:"5"}}:answer);
  const again=card.getByRole("button",{name:"Check rating again",exact:true});
  await expect(card.getByRole("alert")).toHaveText("Rating unavailable. Check again.");
  await expect(card.getByRole("combobox",{name:"Rate completed visit"})).toHaveCount(0);
  await expect(history.getByRole("article").filter({hasText:unfinished.slot.service}).getByText("Rate completed visit")).toHaveCount(0);
  await again.focus();
  expect((await again.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await card.evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-completed-rating-recovery.png"),animations:"disabled",
    style:"nextjs-portal{display:none}header.sq-nav{visibility:hidden}"});
  try{
    await page.keyboard.press("Enter");
    await expect(again).toBeFocused();
    await expect(again).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect.poll(()=>reads.length).toBe(2);
  }finally{release({json:{stars:null}});}
  await expect(card.getByRole("combobox",{name:"Rate completed visit"})).toHaveValue("0");
  await expect(card.getByRole("button",{name:"Save rating",exact:true})).toBeDisabled();
  await expect(again).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(again).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("390px mismatched save receipt never replays; verified existing rating is restored before edits",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const {card,writes,reads}=await setup(page,n=>({json:{stars:n===1?2:4}}),
    n=>({json:{stars:n===1?3:5}}));
  const stars=card.getByRole("combobox",{name:"Rate completed visit",exact:true});
  const save=card.getByRole("button",{name:"Save rating",exact:true});
  await expect(stars).toHaveValue("2");
  await stars.selectOption("4");
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByRole("alert")).toHaveText("Rating change not confirmed. Check before saving again.");
  await expect(save).toHaveCount(0);
  const again=card.getByRole("button",{name:"Check rating again",exact:true});
  await expect(again).toBeFocused();
  expect(reads).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(stars).toHaveValue("4");
  await expect(save).toBeDisabled();
  expect(writes).toEqual([{method:"POST",body:{stars:4}}]);
  await stars.selectOption("5");
  await save.click();
  await expect(card.getByRole("status")).toHaveText("Verified rating saved.");
  expect(writes).toEqual([{method:"POST",body:{stars:4}},{method:"POST",body:{stars:5}}]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
