import {randomUUID} from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";
import {expect,test} from "@playwright/test";

test("Account verifies a committed sign-out without repeating a lost response",async({page,playwright})=>{
  test.skip(process.env.SMARTQUEUE_ACTUAL_SHIFT!=="1","Requires a disposable PostgreSQL test database and loopback API.");
  test.setTimeout(90_000);
  const base=`http://127.0.0.1:${Number(process.env.SMARTQUEUE_GROUP_API_PORT??8188)}/api/v1`;
  const web={Origin:"https://winterfell.test","X-Winterfell-Web":"1"};
  const sessions="/auth/web/sessions";
  const identifier=`account-sessions+${randomUUID()}@example.com`;
  const api=await playwright.request.newContext();
  const secondBrowser=await playwright.request.newContext();
  try{
    const enrolled=await api.post(base+"/auth/register",{data:{channel:"email",identifier}});
    expect(enrolled.status()).toBe(202);
    const firstChallenge=await enrolled.json();
    async function signIn(browser,challenge){
      const response=await browser.post(base+"/auth/web/verify-otp",{headers:web,data:{challenge_id:challenge.challenge_id,code:"640625"}});
      expect(response.status()).toBe(200);
      const session=await response.json();
      const cookie=response.headers()["set-cookie"]?.split(";",1)[0];
      expect(cookie).toMatch(/^__Host-wf_session=/);
      return {id:session.session_id,headers:{...web,Cookie:cookie,"X-Winterfell-Session":session.session_id}};
    }
    const current=await signIn(api,firstChallenge);
    const resend=Date.parse(firstChallenge.resend_after);
    expect(Number.isFinite(resend)).toBe(true);
    await delay(Math.max(0,resend-Date.now()+500));
    const secondChallenge=await secondBrowser.post(base+"/auth/login",{data:{channel:"email",identifier}});
    expect(secondChallenge.status()).toBe(202);
    const other=await signIn(secondBrowser,await secondChallenge.json());
    expect(other.id).not.toBe(current.id);
    const writes=[];
    let reads=0;
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.slice("/api/v1".length);
      const headers=await req.allHeaders();
      if(req.method()!=="GET"){
        expect(path).toBe(`${sessions}/${other.id}/revoke`);
        expect(headers["x-winterfell-session"]).toBe(current.id);
        const reply=await api.post(base+path,{headers:current.headers});
        expect(reply.status()).toBe(200);
        expect(await reply.json()).toEqual({status:"revoked"});
        writes.push(path);
        return route.fulfill({status:503,json:{message:"Synthetic lost response"}});
      }
      if(path===sessions){reads++;expect(headers["x-winterfell-session"]).toBe(current.id);}
      const response=await api.get(base+path+url.search,{headers:current.headers});
      return route.fulfill({status:response.status(),contentType:"application/json",body:await response.body()});
    });
    await page.setViewportSize({width:390,height:844});
    await page.goto("/account");
    const panel=page.getByRole("region",{name:"Active sessions"});
    const open=panel.getByRole("button",{name:"Review active sessions"});
    await expect(open).toBeVisible();
    await open.press("Enter");
    const review=panel.getByRole("button",{name:"Review sign-out"});
    await expect(review).toHaveCount(1);
    await review.press("Enter");
    await expect(panel.getByRole("button",{name:"Keep session"})).toBeFocused();
    expect(writes).toEqual([]);
    await panel.getByRole("button",{name:"Confirm sign-out"}).press("Enter");
    const retry=panel.getByRole("button",{name:"Check active sessions again"});
    await expect(retry).toBeFocused();
    expect(reads).toBe(1);
    expect((await secondBrowser.get(base+sessions,{headers:other.headers})).status()).toBe(401);
    await page.keyboard.press("Enter");
    await expect(panel.getByText("This browser is your only active session.")).toBeVisible();
    await expect(review).toHaveCount(0);
    expect(reads).toBe(2);
    expect(writes).toEqual([`${sessions}/${other.id}/revoke`]);
    expect((await api.get(base+"/auth/web/session",{headers:current.headers})).status()).toBe(200);
  }finally{
    if(!page.isClosed())await page.unrouteAll({behavior:"wait"});
    await Promise.all([api.dispose(),secondBrowser.dispose()]);
  }
});
