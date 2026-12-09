import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {expect,test} from "@playwright/test";

test.skip(process.env.SMARTQUEUE_ACTUAL_VERIFICATION_REVIEW !== "1","Requires the disposable loopback reviewer test stack.");
test.use({trace:"off",screenshot:"off",video:"off"});
const base="http://127.0.0.1:8188/api/v1";
const web={Origin:"https://winterfell.test","X-Winterfell-Web":"1"};

test("real reviewer browser decision is visible in the real owner API",async({page,playwright})=>{
  const fixturePython=process.env.SMARTQUEUE_FIXTURE_PYTHON;
  if(!fixturePython)throw new Error("Fixture Python is required.");
  const api=await playwright.request.newContext();
  let reviewerId;
  function changeGrant(operation,userId){
    execFileSync(fixturePython,["-c",`
import os,sys
from uuid import UUID
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
url=make_url(os.environ["MFA_TEST_DATABASE_URL"])
if url.drivername!="postgresql+psycopg" or url.host!="127.0.0.1" or url.port!=55463 or url.database!="winterfell_privileged_mfa_test" or url.query:
    raise RuntimeError("Refusing non-fixture database")
operation,user_id=sys.argv[1],UUID(sys.argv[2])
sql={
    "insert":"INSERT INTO business_verification_test_reviewers (user_id) VALUES (:id)",
    "delete":"DELETE FROM business_verification_test_reviewers WHERE user_id=:id",
}[operation]
engine=create_engine(url,hide_parameters=True)
with engine.begin() as conn:
    conn.execute(text(sql),{"id":user_id})
engine.dispose()
`,operation,userId],{stdio:["ignore","ignore","pipe"]});
  }
  async function post(path,data,headers,status,client=api){
    const response=await client.post(base+path,{data,headers,maxRedirects:0});
    expect(response.status(),"Status for "+path).toBe(status);
    return response;
  }
  async function signIn(){
    const client=await playwright.request.newContext();
    try {
      const registration=await post("/auth/register",{
        channel:"email",identifier:"review-browser-"+randomUUID()+"@example.com",
      },{},202,client);
      const login=await post("/auth/web/verify-otp",{
        challenge_id:(await registration.json()).challenge_id,code:"640625",
      },web,200,client);
      const cookie=login.headers()["set-cookie"]?.split(";",1)[0];
      if(!cookie?.startsWith("__Host-wf_session="))throw new Error("Fixture session cookie not available.");
      const session=await login.json();
      return {id:session.user_id,cookie,headers:{...web,Cookie:cookie,"X-Winterfell-Session":session.session_id}};
    } finally { await client.dispose(); }
  }
  try{
    const owner=await signIn(),reviewer=await signIn();
    reviewerId=reviewer.id;
    changeGrant("insert",reviewerId);
    const provider="Synthetic reviewer studio "+randomUUID().slice(0,6);
    const tenant=await post("/tenants",{name:provider,slug:"review-"+randomUUID(),category:"salon",timezone:"UTC"},
      {...owner.headers,"Idempotency-Key":randomUUID()},201);
    const ownerScope={...owner.headers,"X-Tenant-ID":(await tenant.json()).id};
    await post("/business-verification/request",{attested:true},ownerScope,200);
    await post("/business-verification/test-evidence",{registry_reference:"TEST-ABC12345"},ownerScope,200);
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),source=await req.allHeaders(),url=new URL(req.url());
      const headers={...web,Cookie:reviewer.cookie};
      for(const name of ["x-winterfell-session","content-type"]){
        if(source[name])headers[name]=source[name];
      }
      const data=req.postDataBuffer();
      const response=await api.fetch(base+url.pathname.slice("/api/v1".length)+url.search,{
        headers,method:req.method(),...(data?{data}:{}),maxRedirects:0,
      });
      await route.fulfill({status:response.status(),contentType:"application/json",body:await response.body()});
    });
    await page.goto("/platform-verification");
    const card=page.getByRole("listitem").filter({hasText:provider});
    await card.getByRole("button",{name:"Review for approval"}).click();
    await page.getByLabel("Decision reason").selectOption("details_confirmed");
    await page.getByRole("button",{name:"Record test decision"}).click();
    await expect(page.getByText("Test decision recorded for "+provider+".")).toBeVisible();
    await expect(card).toHaveCount(0);
    const receipt=await api.get(base+"/business-verification/test-result",{headers:ownerScope,maxRedirects:0});
    expect(receipt.status()).toBe(200);
    expect((await receipt.json()).result).toEqual({
      decision:"approved",reason:"details_confirmed",decided_at:expect.any(String),
    });
  }finally{
    if(reviewerId)changeGrant("delete",reviewerId);
    await api.dispose();
  }
});
