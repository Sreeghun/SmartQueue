import {expect,test} from "@playwright/test";

test.skip(process.env.SMARTQUEUE_MFA_UI_FIXTURES === "1", "This exercises the default build with the test MFA UI disabled");
test.use({trace:"off",screenshot:"off",video:"off",reducedMotion:"reduce"});

const session={session_id:"disabled-mfa-fixture-session",user_id:"fixture-owner",expires_at:"2099-01-01T00:00:00Z",
  can_use_operations:true,can_use_queue:true};
const tenant={id:"disabled-mfa-studio",name:"Synthetic workspace",role:"owner",timezone:"UTC",status:"active"};

for(const [width,zoom] of [[320,200],[390,175]])test(`default Workspace exposes no test MFA action at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const mfaRequests=[];
  const writes=[];
  await page.route("**/api/v1/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
    const headers={
      "Access-Control-Allow-Origin":req.headers().origin||"*",
      "Access-Control-Allow-Credentials":"true",
      "Access-Control-Allow-Methods":"GET, OPTIONS",
      "Access-Control-Allow-Headers":"Accept, Content-Type, X-Winterfell-Web, X-Winterfell-Session, X-Tenant-ID",
    };
    if(path.startsWith("/privileged-mfa")){
      mfaRequests.push(req.method());
      return route.fulfill({status:404,json:{},headers});
    }
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
    if(req.method()!=="GET"){
      writes.push(req.method());
      return route.fulfill({status:405,json:{},headers});
    }
    if(path==="/auth/web/session")return route.fulfill({json:session,headers});
    if(path==="/tenants")return route.fulfill({json:{items:[tenant]},headers});
    if(path==="/services")return route.fulfill({json:{items:[]},headers});
    return route.fulfill({json:[],headers});
  });
  await page.goto("/operations?tab=calendar");
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  await expect(page.getByLabel("Active business")).toHaveValue(tenant.id);
  const staff=page.getByRole("link",{name:"Staff access",exact:true});
  const calendar=page.getByRole("link",{name:"Calendar",exact:true});
  const openStaff=async()=>{
    if(!(await staff.isVisible()))await page.getByRole("button",{name:"More tools",exact:true}).press("Enter");
    await expect(staff).toBeVisible();
    await staff.press("Enter");
  };
  await openStaff();
  const panel=page.getByRole("region",{name:"Owner account protection"});
  await expect(page.getByRole("heading",{name:"Invite verified staff",exact:true})).toBeVisible();
  await expect(panel.getByText("Unavailable",{exact:true})).toBeVisible();
  await expect(panel.getByText("Test verification is disabled in this environment. Production enrollment and recovery are not available.")).toBeVisible();
  await expect(panel.locator("button, input, form, [tabindex='0']")).toHaveCount(0);
  await expect(panel.getByRole("group",{name:/setup key|backup codes/i})).toHaveCount(0);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await calendar.press("Enter");
  await expect(panel).toHaveCount(0);
  await openStaff();
  await expect(panel.getByText("Unavailable",{exact:true})).toBeVisible();
  await expect(panel.locator("button, input, form")).toHaveCount(0);
  expect(mfaRequests).toEqual([]);
  expect(writes).toEqual([]);
});
