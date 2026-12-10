import {expect,test} from "@playwright/test";

test("two public business pages carry only their own brand, business day and unselected appointment",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install({time:new Date("2026-12-08T18:00:00Z")});
  const subjects=[
    {id:"31883db4-e390-4d0c-9b74-20bee9a960ff",name:"Demo Coral Salon",service:"Hair styling",
      professional:"Sample Coral stylist",timezone:"Asia/Kolkata",day:"2026-12-09",category:"salon"},
    {id:"31883db4-e390-4d0c-9b74-20bee9a960fe",name:"Demo Marigold Spa",service:"Relaxation session",
      professional:"Sample Marigold therapist",timezone:"America/Los_Angeles",day:"2026-12-08",category:"spa"},
  ];
  const byId=new Map(subjects.map(subject=>[subject.id,subject]));
  const reads=[],writes=[];
  await page.route("**/api/v1/**",route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname.replace("/api/v1","");
    if(req.method()!=="GET"){
      writes.push(path);
      return route.fulfill({status:405,json:{}});
    }
    if(path==="/auth/web/session")return route.fulfill({status:401,json:{}});
    const identity=path.match(/^\/businesses\/([^/]+)\/profile$/);
    if(identity){
      const s=byId.get(identity[1]);
      return s?route.fulfill({json:{id:s.id,name:s.name,category:s.category,timezone:s.timezone,
        description:s.name+" public demo",locality:"Synthetic district",rating:null,rating_count:0}})
        :route.fulfill({status:404,json:{}});
    }
    if(path==="/schedule/catalog"){
      const scoped=url.searchParams.get("tenant_id"),s=byId.get(scoped),day=url.searchParams.get("day");
      if(day&&scoped)reads.push([scoped,day]);
      return route.fulfill({json:s&&(!day||day===s.day)?[{
        id:s.id+"-slot",tenant_id:s.id,professional_id:s.id,service_id:s.id,
        business:s.name,branch_name:"Sample branch",category:s.category,timezone:s.timezone,
        professional:s.professional,specialty:s.service,service:s.service,
        starts_at:"2026-12-08T19:00:00Z",ends_at:"2026-12-08T19:30:00Z",duration_min:30,buffer_min:0,
        allocation:"appointment",available:true,published:true,estimated_start:"2026-12-08T19:00:00Z",
        estimated_finish:"2026-12-08T19:30:00Z",upper_finish:"2026-12-08T19:45:00Z",
      }]:[]});
    }
    return route.fulfill({status:404,json:{}});
  });
  for (const [i,s] of subjects.entries()){
    const other=subjects[1-i];
    await page.goto("/business/"+s.id);
    await expect(page.getByRole("heading",{name:s.name,exact:true})).toBeVisible();
    await expect(page.getByText(other.name,{exact:true})).toHaveCount(0);
    const link=page.getByRole("link",{name:"Go to appointment booking"});
    await expect(link).toHaveAttribute("href","/book?"+new URLSearchParams({business:s.id,day:s.day})+"#discover");
    await link.click();
    const dialog=page.getByRole("dialog",{name:"Book your visit"});
    await expect(dialog.getByRole("heading",{name:s.name,exact:true})).toBeVisible();
    await expect(dialog.getByText(other.professional,{exact:false})).toHaveCount(0);
    await expect(dialog.getByLabel("Jump to date")).toHaveValue(s.day);
    await expect(dialog.getByRole("button",{name:s.professional+" · "+s.service,exact:false})).toHaveAttribute("aria-pressed","false");
    await dialog.getByRole("button",{name:"Close booking"}).click();
    await expect(dialog).not.toBeVisible();
  }
  expect(reads).toContainEqual([subjects[0].id,subjects[0].day]);
  expect(reads).toContainEqual([subjects[1].id,subjects[1].day]);
  expect(reads.every(([id,day])=>byId.get(id)?.day===day)).toBe(true);
  expect(writes).toEqual([]);
});
