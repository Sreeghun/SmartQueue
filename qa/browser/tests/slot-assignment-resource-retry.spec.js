import {expect,test} from '@playwright/test';

const alpha='fixture-alpha', beta='fixture-beta';
const item=(id,name)=>({id,name,active:true});
const answer=items=>({items,next_cursor:null});
const delayed=()=>{
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  return {wait,release};
};

for(const [width,text] of [[320,200],[390,175]]) {
  test(`manual reserve retries resources in the selected branch without submitting at ${width}px`, async({page})=>{
    await page.setViewportSize({width,height:850});
    await page.emulateMedia({reducedMotion:'reduce'});
    const writes=[],reads=[];
    const retryAlpha=delayed(), staleAlpha=delayed(), staleDone=delayed();
    const session={session_id:'fixture-session',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true};
    const tenant={id:'fixture-studio',name:'Sample Studio',role:'manager',status:'active',timezone:'Asia/Kolkata'};
    await page.route('**/api/v1/**',async route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1','');
      if(request.method()!=='GET'){
        writes.push([request.method(),path]);
        return route.fulfill({status:409,json:{code:'UNEXPECTED_WRITE'}});
      }
      if(path==='/resources'&&url.searchParams.has('branch_id')){
        const branch=url.searchParams.get('branch_id');
        reads.push(branch);
        expect(request.headers()['x-tenant-id']).toBe(tenant.id);
        expect(request.headers()['x-winterfell-session']).toBe(session.session_id);
        if(branch===beta)return route.fulfill({json:answer([item('beta-ready','Current Beta equipment')])});
        if(reads.length===1)return route.fulfill({status:503,json:{message:'Equipment temporarily unavailable.'}});
        if(reads.length===2){
          await retryAlpha.wait;
          return route.fulfill({json:answer([item('alpha-ready','Alpha equipment after retry')])});
        }
        await staleAlpha.wait;
        try{await route.fulfill({json:answer([item('alpha-old','Superseded Alpha equipment')])});}
        catch{/* Expected when switching branch aborts the request. */}
        finally{staleDone.release();}
        return;
      }
      const responses={
        '/auth/web/session':session,
        '/tenants':answer([tenant]),
        '/services':answer([item('fixture-service','Sample consultation')]),
        '/schedule/professionals':[item('fixture-professional','Sample staff')],
        '/branches':answer([item(alpha,'LongSyntheticBranchName'.repeat(4)),item(beta,'Beta branch')]),
      };
      return route.fulfill({json:responses[path]??[]});
    });

    try{
      await page.goto('/operations?tab=configuration');
      await page.addStyleTag({content:`html{font-size:${text}%!important}`});
      const summary=page.locator('#manual-reserve-heading');
      const panel=summary.locator('..');
      await summary.press('Enter');
      const branch=panel.getByLabel('Branch (optional)');
      const resource=panel.getByLabel('Resource (optional)');
      await branch.selectOption(alpha);
      await expect(panel.getByRole('alert')).toHaveText('Could not load resources.');

      const retry=panel.getByRole('button',{name:'Retry resources',exact:true});
      await retry.focus();
      await page.keyboard.press('Enter');
      await expect.poll(()=>reads).toEqual([alpha,alpha]);
      await expect(retry).toBeDisabled();
      await expect(panel.getByRole('status')).toHaveText('Retrying resources for this branch.');
      await page.keyboard.press('Enter');
      retryAlpha.release();
      const reload=panel.getByRole('button',{name:'Refresh resources',exact:true});
      await expect(reload).toBeEnabled();
      await expect(resource.locator('option[value="alpha-ready"]')).toHaveCount(1);
      await expect(branch).toHaveValue(alpha);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      expect(reads).toEqual([alpha,alpha]);
      expect(writes).toEqual([]);

      await reload.press('Enter');
      await expect.poll(()=>reads).toEqual([alpha,alpha,alpha]);
      await branch.selectOption(beta);
      await expect(resource.locator('option[value="beta-ready"]')).toHaveCount(1);
      staleAlpha.release();
      await staleDone.wait;
      await expect(branch).toHaveValue(beta);
      await expect(resource.locator('option')).toHaveCount(2);
      await expect(resource.locator('option[value="alpha-old"]')).toHaveCount(0);
      await expect(resource.locator('option[value="alpha-ready"]')).toHaveCount(0);
      await expect(panel.getByRole('alert')).toHaveCount(0);
      expect(reads).toEqual([alpha,alpha,alpha,beta]);
      expect(writes).toEqual([]);
      expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1
        &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }finally{
      retryAlpha.release();
      staleAlpha.release();
    }
  });
}
