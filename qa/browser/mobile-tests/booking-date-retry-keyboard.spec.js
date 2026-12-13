import {expect,test} from "@playwright/test";

const day="2026-12-12",tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const slot=(date)=>({
  id:"sample-slot-"+date,tenant_id:tenant,business:"Sample wellness studio",
  category:"salon",service:"Consultation",professional:"Sample professional",specialty:"Wellness",
  timezone:"Asia/Kolkata",branch_name:"Sample branch",allocation:"appointment",available:true,published:true,
  duration_min:30,buffer_min:0,starts_at:date+"T10:00:00Z",ends_at:date+"T10:30:00Z",
  estimated_start:date+"T10:00:00Z",estimated_finish:date+"T10:30:00Z",upper_finish:date+"T10:30:00Z",
});

test.use({reducedMotion:"reduce"});
for(const width of [320,390]){
  test(`Keep keyboard focus while retrying the same scoped visit date at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:780});
    await page.clock.install({time:new Date("2026-12-10T09:00:00Z")});
    const reads=[],writes=[];
    let release,settled;
    const oldResponse=new Promise(resolve=>{settled=resolve;});
    const held=new Promise(resolve=>{release=resolve;});
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),url=new URL(req.url()),params=url.searchParams;
      if(req.method()!=="GET")writes.push(url.pathname);
      if(!url.pathname.endsWith("/schedule/catalog"))return route.fulfill({status:404,json:{}});
      const requestedDay=params.get("day");
      if(!requestedDay)return route.fulfill({json:[slot(day)]});
      reads.push([params.get("tenant_id"),requestedDay,params.get("service")]);
      if(reads.length===1)return route.fulfill({json:{items:[]}});
      if(reads.length===2){
        await held;
        return route.fulfill({json:[{...slot(day),professional:"Late stale clinician"}]}).catch(()=>{}).finally(settled);
      }
      return route.fulfill({json:[slot(requestedDay)]});
    });
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).press("Enter");
    const service=page.getByRole("textbox",{name:"Search by service",exact:true});
    await service.fill("Consultation");
    await page.getByRole("button",{name:"Find service",exact:true}).press("Enter");
    await expect(page.getByText("Next available service: Consultation")).toBeVisible();
    await page.getByRole("button",{name:"Explore availability",exact:true}).press("Enter");
    const dialog=page.getByRole("dialog");
    const retry=dialog.getByRole("button",{name:"Check this date again",exact:true});
    await expect(dialog.getByRole("alert").filter({hasText:"Availability could not be read."})).toBeVisible();
    await page.addStyleTag({content:'[role="dialog"] [dir="auto"]{font-size:26px!important;line-height:1.35!important}'});
    try{
      await retry.press("Enter");
      await expect.poll(()=>reads.length).toBe(2);
      await expect(retry).toBeFocused();
      await expect(retry).toHaveAttribute("aria-busy","true");
      await page.keyboard.press("Enter");
      expect(reads).toHaveLength(2);
      await page.clock.fastForward(12_100);
      await expect(dialog.getByRole("alert").filter({hasText:"Availability took too long."})).toBeVisible();
      await expect(retry).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("button",{name:/Sample professional · Consultation · Sample branch/})).toBeVisible();
      await expect(retry).toBeFocused();
    }finally{release();}
    await oldResponse;
    await expect(dialog.getByText(day,{exact:true})).toBeVisible();
    await expect(dialog.getByText("Showing services matching Consultation",{exact:true})).toBeVisible();
    await expect(dialog.getByText("Your reservation",{exact:true})).toHaveCount(0);
    await expect(dialog.getByText(/Late stale clinician/)).toHaveCount(0);
    expect(reads).toEqual([[tenant,day,"Consultation"],[tenant,day,"Consultation"],[tenant,day,"Consultation"]]);
    expect(writes).toEqual([]);
  });
}
