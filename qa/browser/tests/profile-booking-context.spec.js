import {expect,test} from "@playwright/test";

const business="31883db4-e390-4d0c-9b74-20bee9a960ff";
const foreign="31883db4-e390-4d0c-9b74-20bee9a960fe";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const branch="Central & East";
const profile={id:business,name:"Context studio",category:"salon",description:"Synthetic profile",
  locality:"Locality",timezone:"Asia/Kolkata",rating:null,rating_count:0};
const instant="2026-12-08T19:00:00Z",day="2026-12-09";
const slot={id:"matching",tenant_id:business,professional_id:professional,service_id:"cut",
  business:profile.name,branch_name:branch,category:"salon",timezone:profile.timezone,
  professional:"Matching stylist",specialty:"Synthetic specialty",service:"Matching cut",
  starts_at:instant,ends_at:"2026-12-08T19:30:00Z",duration_min:30,buffer_min:0,
  allocation:"appointment",available:true,published:true,estimated_start:instant,
  estimated_finish:"2026-12-08T19:30:00Z",upper_finish:"2026-12-08T19:45:00Z"};
const query=(filters={})=>new URLSearchParams({business,day,...filters}).toString();

async function fixture(page,{rows=[slot],profileRows=[slot]}={}){
  await page.clock.install({time:new Date("2026-12-08T18:00:00Z")});
  await page.emulateMedia({reducedMotion:"reduce"});
  const writes=[],contextReads=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url());
    const path=url.pathname.replace("/api/v1","");
    if(req.method()!=="GET")writes.push(path);
    if(path==="/auth/web/session")return route.fulfill({status:401,json:{}});
    if(path===`/businesses/${business}/profile`)return route.fulfill({json:profile});
    if(path===`/businesses/${business}/branches`)return route.fulfill({json:[
      {name:branch,timezone:"America/Los_Angeles",next_appointment:instant},
    ]});
    if(path==="/schedule/catalog"){
      expect(req.headers()["x-winterfell-session"]).toBeUndefined();
      expect(req.headers()["x-tenant-id"]).toBeUndefined();
      expect(req.headers()["cookie"]).toBeUndefined();
      if(url.searchParams.has("day")){
        contextReads.push([url.searchParams.get("tenant_id"),url.searchParams.get("day")]);
        return route.fulfill({json:rows});
      }
      return route.fulfill({json:url.searchParams.get("tenant_id")===business?profileRows:[]});
    }
    return route.fulfill({status:404,json:{}});
  });
  return {writes,contextReads};
}

for(const [name,path,filters] of [
  ["business",`/business/${business}`,{}],
  ["professional",`/business/${business}/professionals/${professional}`,{professional}],
  ["branch",`/business/${business}/branches/${Buffer.from(branch).toString("hex")}`,{branch}],
]){
  test(`${name} profile opens fresh tenant-day booking without selecting or writing`,async({page})=>{
    const {writes,contextReads}=await fixture(page,{rows:[slot,
      {...slot,id:"foreign",tenant_id:foreign,professional:"Foreign stylist"},
      {...slot,id:"unpublished",published:false,professional:"Hidden stylist"}]});
    await page.goto(path);
    const link=page.getByRole("link",{name:"Go to appointment booking"});
    await expect(link).toHaveAttribute("href","/book?"+query(filters)+"#discover");
    await link.click();
    const modal=page.getByRole("dialog",{name:"Book your visit"});
    await expect(modal).toBeVisible();
    await expect(modal.getByLabel("Jump to date")).toHaveValue(day);
    await expect(modal.getByRole("button",{name:/Matching stylist · Matching cut/})).toHaveAttribute("aria-pressed","false");
    await expect(modal.getByText("Foreign stylist")).toHaveCount(0);
    await expect(modal.getByText("Hidden stylist")).toHaveCount(0);
    await expect(modal.getByRole("heading",{name:"Your visit, at a glance"})).toBeVisible();
    expect(contextReads.length).toBeGreaterThan(0);
    expect(contextReads.every(([id,date])=>id===business&&date===day)).toBe(true);
    expect(writes).toEqual([]);
  });
}

for(const [name,search,rows] of [
  ["duplicate",query()+"&business="+business,[slot]],
  ["foreign",query({business:foreign}),[slot]],
  ["stale",query(),[{...slot,starts_at:"2026-12-08T17:00:00Z"}]],
  ["contradictory",query({professional,branch}),[
    {...slot,id:"wrong-branch",branch_name:"Different branch"},
    {...slot,id:"wrong-professional",professional_id:foreign},
  ]],
  ["unpublished",query(),[{...slot,published:false}]],
]){
  test(`${name} context falls back visibly to discovery with no writes`,async({page})=>{
    const {writes,contextReads}=await fixture(page,{rows});
    await page.goto("/book?"+search+"#discover");
    await expect(page.getByText(/profile availability link is invalid, expired or no longer available/)).toBeVisible();
    await expect(page.getByRole("dialog",{name:"Book your visit"})).not.toBeVisible();
    if(name==="duplicate")expect(contextReads).toEqual([]);
    expect(writes).toEqual([]);
  });
}
