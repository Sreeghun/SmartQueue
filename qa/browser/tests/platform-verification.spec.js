import {expect, test} from "@playwright/test";

const endpoint="/platform/business-verification";
const base={
  submitted_at:"2026-12-09T06:00:00Z",business_category:"salon",
};
const studio={...base,tenant_id:"a86ac5ae-60f1-4d0e-890e-34e993bfc609",business_name:"Synthetic Studio",business_slug:"synthetic-studio"};
const salon={...base,tenant_id:"b86ac5ae-60f1-4d0e-890e-34e993bfc610",business_name:"Synthetic Salon",business_slug:"synthetic-salon"};

test("production does not serve the test reviewer workspace", async ({page})=>{
  test.skip(process.env.SMARTQUEUE_VERIFY_LOCAL_BUSINESS_RESULT === "1","Requires the production configuration.");
  const response=await page.goto("/platform-verification");
  expect(response.status()).toBe(404);
  await expect(page.getByRole("heading",{name:"Business verification review"})).toHaveCount(0);
});

test.describe("local business reviewer workspace",()=>{
  test.skip(process.env.SMARTQUEUE_VERIFY_LOCAL_BUSINESS_RESULT !== "1","Requires the explicitly opted-in development server.");

  async function mock(page, {denied=false,race=false}={}) {
    let rows=[studio,salon];
    const decisions=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session") return route.fulfill({json:{
        session_id:"synthetic-review-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,can_use_queue:false,
      }});
      if(path.startsWith(endpoint)){
        expect(req.headers()["x-winterfell-session"]).toBe("synthetic-review-session");
        expect(req.headers()["x-tenant-id"]).toBeUndefined();
      }
      if(path===endpoint+"/pending"){
        return denied ? route.fulfill({status:403,json:{code:"PERMISSION_DENIED",message:"No grant."}})
          : route.fulfill({json:rows});
      }
      if(path.startsWith(endpoint+"/requests/")&&path.endsWith("/evidence")){
        return route.fulfill({json:{evidence:{registry_reference:"TEST-ABC12345"}}});
      }
      const match=path.match(new RegExp("^"+endpoint+"/requests/(.+)/decision$"));
      if(match&&req.method()==="POST"){
        const body=req.postDataJSON();
        decisions.push({tenant:match[1],...body});
        rows=rows.filter(row=>row.tenant_id!==match[1]);
        return race ? route.fulfill({status:409,json:{code:"ALREADY_DECIDED",message:"Already decided."}})
          : route.fulfill({json:{...body,decided_at:"2026-12-09T07:00:00Z"}});
      }
      return route.fulfill({status:404,json:{}});
    });
    return decisions;
  }

  test("requires confirmation and a reason, then refreshes after each receipt",async({page},testInfo)=>{
    const decisions=await mock(page);
    await page.setViewportSize({width:430,height:900});
    await page.goto("/platform-verification");
    await expect(page.getByRole("heading",{name:"Business verification review"})).toBeVisible();
    const studioCard=page.getByRole("listitem").filter({hasText:"Synthetic Studio"});
    await studioCard.getByRole("button",{name:"Review for approval"}).click();
    const confirm=page.getByRole("region",{name:"Confirm test approval"});
    await expect(confirm.getByRole("heading")).toBeFocused();
    const record=confirm.getByRole("button",{name:"Record test decision"});
    await expect(record).toBeDisabled();
    expect(decisions).toHaveLength(0);
    await confirm.getByRole("button",{name:"Back to queue"}).click();
    await expect(studioCard.getByRole("button",{name:"Review for approval"})).toBeFocused();
    await studioCard.getByRole("button",{name:"Review for approval"}).click();
    await confirm.getByLabel("Decision reason").selectOption("details_confirmed");
    await expect(confirm.getByText("Synthetic registry reference: TEST-ABC12345")).toBeVisible();
    await page.locator("#wf-main").screenshot({path:testInfo.outputPath("verification-review-confirmation.png"),animations:"disabled"});
    await record.click();
    await expect(page.getByText("Test decision recorded for Synthetic Studio.")).toBeVisible();
    await expect(studioCard).toHaveCount(0);
    const salonCard=page.getByRole("listitem").filter({hasText:"Synthetic Salon"});
    await salonCard.getByRole("button",{name:"Review for rejection"}).click();
    const reject=page.getByRole("region",{name:"Confirm test rejection"});
    await reject.getByLabel("Decision reason").selectOption("insufficient_evidence");
    await reject.getByRole("button",{name:"Record test decision"}).click();
    await expect(page.getByText("No pending requests for this reviewer.")).toBeVisible();
    expect(decisions).toEqual([
      {tenant:studio.tenant_id,decision:"approved",reason:"details_confirmed"},
      {tenant:salon.tenant_id,decision:"rejected",reason:"insufficient_evidence"},
    ]);
  });

  test("withholds requests and controls from a session without reviewer authority",async({page})=>{
    const decisions=await mock(page,{denied:true});
    await page.goto("/platform-verification");
    await expect(page.locator("#wf-main").getByRole("alert")).toHaveText("Reviewer access is unavailable for this session.");
    await expect(page.getByText(studio.business_name)).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Review for approval"})).toHaveCount(0);
    expect(decisions).toEqual([]);
  });

  test("removes stale decisions instead of offering to retry a conflicting write",async({page})=>{
    const decisions=await mock(page,{race:true});
    await page.goto("/platform-verification");
    const studioCard=page.getByRole("listitem").filter({hasText:"Synthetic Studio"});
    await studioCard.getByRole("button",{name:"Review for rejection"}).click();
    await page.getByLabel("Decision reason").selectOption("details_mismatch");
    await page.getByRole("button",{name:"Record test decision"}).click();
    await expect(page.locator("#wf-main").getByRole("alert")).toContainText("Another reviewer already decided");
    await expect(studioCard).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Record test decision"})).toHaveCount(0);
    expect(decisions).toHaveLength(1);
  });
});
