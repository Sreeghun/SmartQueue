import {expect,test} from '@playwright/test';
const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const row=(id,business,starts)=>{
  const end=new Date(Date.parse(starts)+1800000).toISOString();
  return ({id,tenant_id:id,business,category:'salon',service:'Haircut',service_id:'cut',
  professional:'Sample Stylist',professional_id:'pro',specialty:'Styling',timezone:'UTC',
  available:true,published:true,allocation:'appointment',starts_at:starts,ends_at:end,estimated_start:starts,
  estimated_finish:end,upper_finish:end,duration_min:30,buffer_min:0});
};
const match=row('visit-business','Sample Date Studio',day+'T10:00:00Z');
const other=row('other-business','Sample Different Day Studio',new Date(Date.now()+86400000).toISOString());
async function stub(page){
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      const visit=url.searchParams.get('visit_day'), local=url.searchParams.get('day');
      reads.push({visit,local,service:url.searchParams.get('service')});
      return route.fulfill({json:visit||local?[match]:[other,match]});
    }
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  return {reads,writes};
}

test.use({reducedMotion:"reduce"});
for(const width of [320,390])test(`Expo keyboard date search distinguishes applied and edited dates at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:810});
  const {reads,writes}=await stub(page);
  await page.goto('/');
  await page.getByRole('tab',{name:'Explore'}).click();
  await page.addStyleTag({content:'[role="button"] > [dir],input{font-size:24px!important;line-height:1.3!important}'});
  const input=page.getByRole('textbox',{name:'Visit date (YYYY-MM-DD)'});
  const applied=page.getByText("Applied visit date: "+day,{exact:true});
  const unsaved=page.getByText("Apply the edited date to update these results.",{exact:true});
  const invalid=page.getByText("Enter a valid date in YYYY-MM-DD format.",{exact:true});
  await input.fill('2026-02-30');
  await input.press("Enter");
  await expect(invalid).toBeVisible();
  await expect(applied).toHaveCount(0);
  expect(reads.some(r=>r.visit!==null)).toBe(false);
  await input.fill(day);
  await expect(unsaved).toBeVisible();
  await input.press("Enter");
  await expect.poll(()=>reads.at(-1)?.visit).toBe(day);
  const explore=page.getByRole('button',{name:'Explore availability',exact:true});
  await expect(explore).toHaveCount(1);
  await expect(applied).toBeVisible();
  await expect(unsaved).toHaveCount(0);
  const before=reads.length;
  await input.fill("2026-02-30");
  await input.press("Enter");
  await expect(invalid).toBeVisible();
  await expect(unsaved).toBeVisible();
  await expect(applied).toBeVisible();
  await expect(explore).toHaveCount(1);
  expect(reads).toHaveLength(before);
  const apply=page.getByRole("button",{name:"Apply visit date",exact:true});
  const box=await apply.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(width+1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await explore.click();
  await expect.poll(()=>reads.at(-1)).toEqual({visit:null,local:day,service:null});
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Clear visit date'}).click();
  await expect(explore).toHaveCount(2);
  await expect(applied).toHaveCount(0);
  expect(writes).toEqual([]);
});