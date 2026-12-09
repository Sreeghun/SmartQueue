import {expect,test} from '@playwright/test';

for(const role of ['owner','receptionist']){
  test(role+' sees only permitted queue priority controls',async({page},info)=>{
    const tenant={id:'priority-business',name:'Synthetic studio',timezone:'UTC',role,status:'active'};
    const session={session_id:'priority-session',user_id:'demo',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const service={id:'priority-service',name:'Consultation',duration_min:30,active:true};
    const path='/queue/sessions/priority-lane/tokens';
    const waiting=(id,n)=>({id,token_number:n,status:'waiting',version:1,priority_pending:false,priority_bypassed:false});
    const first=waiting('first',51),later=waiting('later',52);
    let tokens=[first,later];
    const changes=[];
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(), endpoint=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET')changes.push({endpoint,body:req.postDataJSON()});
      if(endpoint===path+'/later/priority'){
        const target={...later,priority_pending:true,version:2};
        tokens=[target,{...first,priority_bypassed:true,version:2}];
        return route.fulfill({json:target});
      }
      const data={'/auth/web/session':session,'/tenants':{items:[tenant]},'/services':{items:[service]},
        '/queue/sessions':[{id:'priority-lane',service_id:service.id,status:'open',version:1,
          business_date:new Date().toISOString().slice(0,10)}],'/schedule/queue':[],[path]:tokens}[endpoint];
      return route.fulfill(data?{json:data}:{status:404});
    });
    await page.goto('/queue');
    await page.getByText('Service queue sessions',{exact:true}).click();
    await page.getByText('Waiting tokens for Consultation',{exact:true}).click();
    await expect(page.getByRole('button',{name:'Cancel WF-0052'})).toBeVisible();
    if(role==='receptionist'){
      await expect(page.getByRole('button',{name:'Review priority'})).toHaveCount(0);
      expect(changes).toEqual([]);
      return;
    }
    await page.getByRole('combobox',{name:'Priority ticket',exact:true}).selectOption('later');
    await page.getByRole('combobox',{name:'Priority reason',exact:true}).selectOption('service_recovery');
    expect(changes).toEqual([]);
    const button=page.getByRole('button',{name:'Review priority'});
    page.once('dialog',dialog=>dialog.dismiss());
    await button.click();
    expect(changes).toEqual([]);
    page.once('dialog',dialog=>dialog.accept());
    await button.click();
    await expect(page.getByText('One priority ticket is already next.')).toBeVisible();
    await expect(page.getByRole('button',{name:'Review priority'})).toHaveCount(0);
    expect(changes).toEqual([{endpoint:path+'/later/priority',body:{
      reason:'service_recovery',expected_version:1,expected_head_id:'first',expected_head_version:1,
    }}]);
    await page.locator('details').filter({hasText:'Waiting tokens for Consultation'}).last()
      .screenshot({path:info.outputPath('queue-priority.png'),animations:'disabled'});
  });
}
