import {expect,test} from "@playwright/test";

const id="31883db4-e390-4d0c-9b74-20bee9a960ff";
const professional="5a93f0c5-a1cd-4c32-a248-aced824ff8c0";
const name="Sample appointment professional";
const service="Consultation, styling and aftercare";
const longService="ExtendedConditioningAndFringeCareConsultationWithProductSelection";
const profile={id,name:"Synthetic Studio",category:"salon",description:"",locality:"",timezone:"UTC",rating:null,rating_count:0};
const slot={id:"sample-slot",tenant_id:id,allocation:"appointment",available:true,published:true,
  professional_id:professional,professional:name,starts_at:"2030-01-07T13:00:00Z",
  service,branch_name:"Sample branch",timezone:"UTC"};

for(const [width,zoom] of [[320,200],[390,175]])test(`profile services are identifiable at ${width}px and ${zoom}% text`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install({time:new Date("2030-01-07T12:00:00Z")});
  const writes=[];
  await page.route("**/api/v1/**",route=>{
    const request=route.request(),{pathname}=new URL(request.url());
    if(request.method()!=="GET")writes.push(request.method());
    if(pathname.endsWith("/auth/web/session"))return route.fulfill({status:401,json:{}});
    if(pathname.endsWith("/profile"))return route.fulfill({json:profile});
    if(pathname.endsWith("/schedule/catalog"))return route.fulfill({json:[
      slot,{...slot,id:"later",starts_at:"2030-01-07T14:00:00Z"},
      {...slot,id:"extended",service:longService},
      {...slot,id:"hidden",published:false,service:"Not published"},
      {...slot,id:"other",professional_id:id,service:"Other provider"}
    ]});
    return route.fulfill({status:404,json:{}});
  });
  await page.goto(`/business/${id}/professionals/${professional}`);
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  const list=page.getByRole("list",{name:"Services in this preview",exact:true});
  await expect(list.getByRole("listitem")).toHaveText([service,longService]);
  await expect(page.getByText("These services come from the published appointment preview, not the professional’s full menu.")).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(await list.evaluate(node=>{
    const bounds=node.getBoundingClientRect();
    return [...node.children].every(item=>{
      const range=document.createRange();range.selectNodeContents(item);
      return [...range.getClientRects()].every(rect=>rect.left>=bounds.left-1&&rect.right<=bounds.right+1);
    });
  })).toBe(true);
  if(width===390)await list.locator("..").screenshot({path:info.outputPath("winterfell-professional-preview-services.png")});
  const back=page.getByRole("link",{name:"Back to business profile"});
  await back.focus();
  await page.keyboard.press("Tab");
  const booking=page.getByRole("link",{name:"Go to appointment booking"});
  await expect(booking).toBeFocused();
  const query=new URLSearchParams({business:id,day:"2030-01-07",professional}).toString();
  await expect(booking).toHaveAttribute("href","/book?"+query+"#discover");
  expect(writes).toEqual([]);
});
