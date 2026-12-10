import {expect,test} from '@playwright/test';

const day='2026-12-12';
for(const [width,height,zoom] of [[320,710,200],[390,844,175],[768,740,200],[1280,900,150]]){
  test(`clearing discovery filters restores keyboard focus at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:'reduce'});
    const writes=[],reads=[];
    await page.route('**/api/v1/**',route=>{
      const req=route.request(),url=new URL(req.url());
      if(req.method()!=='GET'){
        writes.push(url.pathname);
        return route.fulfill({status:405,json:{}});
      }
      if(url.pathname.endsWith('/schedule/catalog')){
        reads.push([url.searchParams.get('visit_day'),url.searchParams.get('finish_by')]);
        return route.fulfill({json:[]});
      }
      return route.fulfill({status:401,json:{}});
    });
    await page.goto('/book#discover');
    await page.addStyleTag({content:`html{font-size:${zoom}%}`});
    const date=page.getByLabel('Visit date',{exact:true});
    const finish=page.getByLabel('Estimated finish by',{exact:true});
    const help=page.locator('#discovery-finish-help');
    await expect(finish).toBeDisabled();
    await expect(help).toContainText('Choose a visit date first.');
    await date.fill(day);
    await expect(finish).toBeEnabled();
    await expect(help).not.toContainText('Choose a visit date first.');
    await finish.fill('17:20');
    await expect.poll(()=>reads.at(-1)).toEqual([day,'17:20']);
    for(const widget of [date,finish,page.getByRole('button',{name:'Clear discovery finish-by',exact:true})]){
      await widget.scrollIntoViewIfNeeded();
      const g=await widget.evaluate(node=>{
        const rect=node.getBoundingClientRect(),hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        return {left:rect.left,right:rect.right,top:rect.top,height:rect.height,width:rect.width,
          viewport:innerWidth,hit:node.contains(hit),obstruction:hit?.className,control:node.getAttribute('type')};
      });
      expect(g.height>=44&&g.width>=44&&g.left>=0&&g.right<=g.viewport+1&&g.hit,JSON.stringify(g)).toBe(true);
    }
    await page.getByRole('button',{name:'Clear discovery finish-by',exact:true}).press('Enter');
    await expect(finish).toBeFocused();
    await expect(date).toHaveValue(day);
    await expect(finish).toHaveValue('');
    await expect.poll(()=>reads.at(-1)).toEqual([day,null]);
    await finish.fill('17:20');
    await expect.poll(()=>reads.at(-1)).toEqual([day,'17:20']);
    await page.getByRole('button',{name:'Clear visit date',exact:true}).press('Enter');
    await expect(date).toBeFocused();
    await expect(date).toHaveValue('');
    await expect(finish).toBeDisabled();
    await expect(finish).toHaveValue('');
    await expect(help).toContainText('Choose a visit date first.');
    await expect.poll(()=>reads.at(-1)).toEqual([null,null]);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([]);
  });
}
