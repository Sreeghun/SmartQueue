import {expect,test} from "@playwright/test";
import {createHmac,randomUUID} from "node:crypto";

test.skip(process.env.SMARTQUEUE_MFA_ACTUAL!=="1","Requires the dedicated loopback MFA test environment");
test.use({trace:"off", screenshot:"off", video:"off"});

function sixDigits(base32) {
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits=0, value=0;
  const bytes=[];
  for(const ch of base32){
    const digit=alphabet.indexOf(ch);
    if(digit<0)throw new Error("Invalid synthetic setup format");
    value=(value<<5)|digit;bits+=5;
    if(bits>=8){bits-=8;bytes.push((value>>bits)&255);}
  }
  const time=Buffer.alloc(8);time.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const hash=createHmac("sha1",Buffer.from(bytes)).update(time).digest();
  return String((hash.readUInt32BE(hash.at(-1)&15)&0x7fffffff)%1000000).padStart(6,"0");
}

test("real browser test recovery replaces an authenticator and invalidates the owner session",async({page,playwright})=>{
  test.setTimeout(100000);
  const api=await playwright.request.newContext();
  const base="http://127.0.0.1:8188/api/v1";
  const web={Origin:"https://winterfell.test","X-Winterfell-Web":"1"};
  const mfa="/privileged-mfa";
  async function post(path,data,headers,code){
    const resp=await api.post(base+path,{data,headers,maxRedirects:0});
    expect(resp.status(),"Status for "+path).toBe(code);
    return resp;
  }
  try{
    const reg=await post("/auth/register",{channel:"email",identifier:"mfa-real-"+randomUUID()+"@example.com"},{},202);
    const login=await post("/auth/web/verify-otp",{challenge_id:(await reg.json()).challenge_id,code:"640625"},web,200);
    const cookie=login.headers()["set-cookie"]?.split(";",1)[0];
    if(!cookie?.startsWith("__Host-wf_session="))throw new Error("Test session cookie unavailable");
    const session=await login.json();
    const auth={...web,Cookie:cookie,"X-Winterfell-Session":session.session_id};
    const owner=await post("/tenants",{name:"Synthetic recovery studio",slug:"mfa-"+randomUUID(),category:"salon",timezone:"UTC"},
      {...auth,"Idempotency-Key":randomUUID()},201);
    const tenant=await owner.json();
    const scope={...auth,"X-Tenant-ID":tenant.id};
    const challenge=(await (await post(mfa+"/challenges",{purpose:"enroll"},scope,202)).json()).challenge_id;
    const setup=await (await post(mfa+"/identity",{challenge_id:challenge,code:"178582"},scope,200)).json();
    const batch=await (await post(mfa+"/confirm",{challenge_id:challenge,code:sixDigits(setup.setup_key)},scope,200)).json();
    if(batch.backup_codes?.length!==8)throw new Error("Synthetic backup-code batch unavailable");
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(), source=await req.allHeaders(), url=new URL(req.url());
      const headers={...web,Cookie:cookie};
      for(const name of ["x-winterfell-session","content-type","x-tenant-id","idempotency-key"]){
        if(source[name])headers[name]=source[name];
      }
      const data=req.postDataBuffer();
      const resp=await api.fetch(base+url.pathname.slice("/api/v1".length)+url.search,{
        headers,method:req.method(),...(data?{data}:{}),maxRedirects:0,
      });
      await route.fulfill({status:resp.status(),contentType:"application/json",body:await resp.body()});
    });
    await page.goto("/operations?tab=staff-access");
    const panel=page.getByRole("region",{name:"Owner account protection"});
    await expect(panel).toBeVisible();
    // Respect the actual 30-second server challenge cooldown.
    await new Promise(resolve=>setTimeout(resolve,31_000));
    await panel.getByRole("button",{name:"Recover test authenticator"}).click();
    await panel.getByLabel("Synthetic identity code").fill("178582");
    await panel.getByRole("button",{name:"Confirm identity"}).click();
    await panel.getByLabel("Unused backup code").fill(batch.backup_codes[0]);
    await panel.getByRole("button",{name:"Verify backup code"}).click();
    await panel.getByRole("button",{name:"Show replacement setup key"}).click();
    const secret=panel.getByRole("group",{name:"One-time setup key"}).locator("code");
    await expect(secret).toBeVisible();
    const replacement=await secret.textContent();
    if(!replacement || replacement===setup.setup_key)throw new Error("Replacement key was not distinct");
    await panel.getByLabel("New authenticator code").fill(sixDigits(replacement));
    await panel.getByRole("button",{name:"Confirm replacement and sign out"}).click();
    await expect(page.getByText("Test authenticator replaced. Sign in again to continue.")).toBeVisible();
    await expect(panel).toHaveCount(0);
    const invalid=await api.get(base+"/auth/web/session",{headers:auth,maxRedirects:0});
    expect(invalid.status()).toBe(401);
  }finally{await api.dispose();}
});
