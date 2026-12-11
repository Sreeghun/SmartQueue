import {expect,test} from "@playwright/test";
import decodeQr from "jsqr";

const booking={id:"fixture-reception",token_number:32,source:"self",status:"confirmed",version:1,deadline:null,risk:"none",ahead:null,
  slot:{id:"fixture-slot",tenant_id:"fixture-clinic",allocation:"appointment",starts_at:"2026-12-12T08:00:00Z",
    ends_at:"2026-12-12T08:30:00Z",estimated_finish:"2026-12-12T08:30:00Z",upper_finish:"2026-12-12T08:30:00Z",
    service:"Synthetic clinic consultation",business:"Synthetic Community Clinic",professional:"Sample practitioner",timezone:"Asia/Kolkata"}};
const session={access_token:"synthetic-reception-session",user_id:"fixture-customer",expires_at:"2026-12-13T10:00:00Z"};
const payload="Appointment "+"abcDEF_0123456789-abcdefgh".padEnd(43,"Z");
const checkedIn="Reception has checked you in. Wait for staff to call you.";
const serving="Staff have started your appointment.";
test.use({hasTouch:true,reducedMotion:"reduce"});

test("mobile appointment QR decodes and customer sees staff check-in and start separately",async({page},info)=>{
  await page.setViewportSize({width:320,height:790});
  await page.clock.setFixedTime(new Date("2026-12-12T08:00:00Z"));
  const writes=[];
  let snapshots=[booking];
  let fail=false;
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(path.endsWith("/auth/login"))return route.fulfill({json:{challenge_id:"fixture-challenge"}});
    if(path.endsWith("/auth/verify-otp"))return route.fulfill({json:session});
    if(req.method()!=="GET")writes.push({method:req.method(),path,query:url.search});
    if(path.endsWith("/schedule/bookings"))
      return fail?route.fulfill({status:503,json:{detail:"Temporarily unavailable"}}):route.fulfill({json:snapshots});
    if(path.endsWith("/"+booking.id+"/check-in-code")){
      expect(req.headers().authorization).toBe("Bearer "+session.access_token);
      return route.fulfill({json:{code:payload,expires_at:"2026-12-12T08:03:00Z"}});
    }
    if(path.startsWith("/api/v1/appointment-waitlist"))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:[]});
  });
  await page.goto("/");
  await page.getByRole("tab",{name:"Profile"}).click();
  await page.getByRole("textbox",{name:"Email",exact:true}).fill("reception-test@example.test");
  await page.getByRole("button",{name:"Request code",exact:true}).click();
  await page.getByRole("textbox",{name:"Six-digit verification code",exact:true}).fill("123456");
  await page.getByRole("button",{name:"Verify",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign out",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"My Token",exact:true}).click();
  await page.addStyleTag({content:"html{zoom:1.25}"});
  const show=page.getByRole("button",{name:"Show check-in QR",exact:true});
  const qr=page.getByRole("img",{name:"Appointment check-in QR code",exact:true});
  await expect(show).toBeVisible();
  expect(writes).toEqual([]);
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Staff will confirm your arrival/)).toBeVisible();
  async function assertFittingCode(){
    await expect.poll(()=>qr.evaluate(node=>{
      const outer=node.parentElement.getBoundingClientRect(),code=node.getBoundingClientRect();
      return code.width>0 && code.width===code.height && code.left>=Math.max(0,outer.left)-1
        && code.right<=Math.min(window.innerWidth,outer.right)+1;
    })).toBe(true);
    const png=await qr.screenshot({animations:"disabled"});
    const {data,width,height}=await page.evaluate(async base64=>{
      const png=new Image();
      png.src="data:image/png;base64,"+base64;
      await png.decode();
      const canvas=document.createElement("canvas");
      canvas.width=png.naturalWidth;canvas.height=png.naturalHeight;
      const ctx=canvas.getContext("2d");
      ctx.drawImage(png,0,0);
      return {data:Array.from(ctx.getImageData(0,0,canvas.width,canvas.height).data),width:canvas.width,height:canvas.height};
    },png.toString("base64"));
    expect(decodeQr(Uint8ClampedArray.from(data),width,height,{inversionAttempts:"dontInvert"})?.data).toBe(payload);
  }
  await assertFittingCode();
  const enlarged=await page.addStyleTag({content:"html{zoom:2}"});
  await assertFittingCode();
  await page.setViewportSize({width:390,height:844});
  await assertFittingCode();
  // Make the synthetic layout screenshot non-scannable regardless of CSS zoom.
  await qr.evaluate(node=>{node.style.backgroundColor="#8B75BF";for(const child of node.children)child.style.visibility="hidden";});
  await qr.evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-qr-layout.png"),animations:"disabled"});
  await enlarged.evaluate(node=>node.remove());
  await page.setViewportSize({width:320,height:790});
  await expect(page.getByText("CONFIRMED",{exact:true})).toBeVisible();
  await expect(page.getByText(checkedIn,{exact:true})).toHaveCount(0);

  const refresh=page.getByRole("button",{name:"Refresh appointments",exact:true});
  snapshots=[{...booking,version:2,status:"checked_in"}];
  await refresh.click();
  await expect(page.getByText("CHECKED IN",{exact:true})).toBeVisible();
  await expect(page.getByText(checkedIn,{exact:true})).toBeVisible();
  await expect(qr).toHaveCount(0);
  await expect(show).toHaveCount(0);
  await expect(page.getByText(serving,{exact:true})).toHaveCount(0);
  const guidance=page.getByText(checkedIn,{exact:true});
  await guidance.evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("winterfell-mobile-checked-in.png"),animations:"disabled"});

  fail=true;
  await refresh.click();
  await expect(page.getByText(/Last loaded visits are read-only/)).toBeVisible();
  await expect(page.getByText(checkedIn,{exact:true})).toHaveCount(0);
  await expect(qr).toHaveCount(0);
  fail=false;
  snapshots=[{...booking,version:3,status:"serving"}];
  await page.setViewportSize({width:390,height:844});
  await refresh.tap();
  await expect(page.getByText("IN SERVICE",{exact:true})).toBeVisible();
  await expect(page.getByText(serving,{exact:true})).toBeVisible();
  await expect(page.getByText(checkedIn,{exact:true})).toHaveCount(0);
  await expect(show).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Cancel booking",exact:true})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
  expect(writes).toEqual([{method:"POST",path:"/api/v1/schedule/bookings/"+booking.id+"/check-in-code",query:""}]);
});
