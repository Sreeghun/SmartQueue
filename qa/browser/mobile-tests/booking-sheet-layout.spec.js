import {expect,test} from "@playwright/test";

const studio="Synthetic Children's Appointments and Family Wellness Centre";
const tenant="31883db4-e390-4d0c-9b74-20bee9a960ff";
const start="2026-12-12T10:00:00Z",end="2026-12-12T10:30:00Z";
const slot={id:"slot",tenant_id:tenant,business:studio,category:"clinic",
  service:"Sample consultation",professional:"Sample Practitioner",specialty:"",timezone:"Asia/Kolkata",
  branch_name:"East & Central",allocation:"appointment",available:true,published:true,duration_min:30,buffer_min:0,
  starts_at:start,ends_at:end,estimated_start:start,estimated_finish:end,upper_finish:end};

for(const [width,height,scale] of [[320,760,1],[320,760,2],[390,844,1.5],[768,900,2],[1280,800,1]]){
  test(`booking sheet date controls stay distinct and reachable at ${width}px and ${scale*100}% text size`,async({page})=>{
    await page.setViewportSize({width,height});
    await page.clock.install({time:new Date("2026-12-10T23:00:00Z")});
    await page.route("**/api/v1/**",route=>route.fulfill({json:route.request().url().includes("/schedule/catalog")?[slot]:[]}));
    await page.goto("/");
    await page.getByRole("tab",{name:"Explore",exact:true}).click();
    await page.getByRole("button",{name:"Explore availability",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByText(studio,{exact:true})).toBeVisible();
    if(scale!==1){
      // Enlarge rendered text alone. This preserves the viewport and stresses text reflow instead of shrinking controls.
      await dialog.evaluate((root,factor)=>{
        const texts=Array.from(root.querySelectorAll("div,span")).filter(node=>node.childElementCount===0&&node.textContent.trim());
        const sizes=texts.map(node=>parseFloat(getComputedStyle(node).fontSize));
        for(const [i,node] of texts.entries()){
          node.style.fontSize=(sizes[i]*factor)+"px";
          node.style.lineHeight="1.25";
        }
      },scale);
    }
    const prev=dialog.getByRole("button",{name:"Previous",exact:true});
    const next=dialog.getByRole("button",{name:"Next",exact:true});
    const date=dialog.getByText(/^2026-12-[0-9][0-9]$/).first();
    await expect(date).toBeVisible();
    const initialDate=await date.innerText();
    await next.scrollIntoViewIfNeeded();
    const rectangles=[];
    for(const target of [prev,date,next]){
      const box=await target.boundingBox();
      expect(box).not.toBeNull();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(width+1);
      rectangles.push(box);
      const textFits=await target.evaluate(node=>{
        const r=document.createRange();r.selectNodeContents(node);
        const b=node.getBoundingClientRect();
        return [...r.getClientRects()].every(t=>t.left>=b.left-1&&t.right<=b.right+1);
      });
      expect(textFits).toBe(true);
    }
    for(let i=0;i<rectangles.length;i++)for(const b of rectangles.slice(i+1)){
      const a=rectangles[i];
      const overlap=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>1&&
        Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>1;
      expect(overlap).toBe(false);
    }
    await next.click({trial:true});
    await next.press("Enter");
    await expect(date).not.toHaveText(initialDate);
    await prev.click();
    await expect(date).toHaveText(initialDate);
    await dialog.getByRole("button",{name:"Close",exact:true}).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
