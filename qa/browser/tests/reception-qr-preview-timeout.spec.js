import {expect,test} from '@playwright/test';
const code='Appointment '+'x'.repeat(43),other='Appointment '+'y'.repeat(43);
for(const [width,zoom,replace] of [[320,200,false],[390,175,false],[320,200,true],[390,175,true]]) test(`reception ${replace?'replaces':'retains'} a timed-out QR code for deliberate preview at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:860});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  let previews=0,writes=0;
  let release,firstFinished=false;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'synthetic-session',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true}});
    if(path==='/tenants')return route.fulfill({json:{items:[{id:'synthetic-studio',name:'Synthetic studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'}]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/appointment-check-in/preview'){
      const first=++previews===1;
      expect(req.postDataJSON()).toEqual({code:!first&&replace?other:code});
      expect(req.headers()['x-tenant-id']).toBe('synthetic-studio');
      expect(req.headers()['x-winterfell-session']).toBe('synthetic-session');
      if(first)await pending;
      try {
        return await route.fulfill({json:{token_number:first?99:12,service:first?'Late obsolete result':'Synthetic consultation',starts_at:'2099-12-31T08:00:00Z',timezone:'Asia/Kolkata'}});
      } catch(error) {
        if(!first||!/Target page, context or browser has been closed|Invalid InterceptionId/.test(String(error)))throw error;
      } finally {
        if(first)firstFinished=true;
      }
    }
    if(req.method()!=='GET')writes++;
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=reception');
  await page.addStyleTag({content:`html{font-size:${zoom}%!important}`});
  const panel=page.getByRole('region',{name:'Appointment QR at reception'});
  const field=panel.getByRole('textbox',{name:'Scan or paste the appointment code'});
  await field.fill(code);
  await field.press('Enter');
  await expect.poll(()=>previews).toBe(1);
  await expect(field).toBeDisabled();
  await page.clock.fastForward(10_001);
  await expect(panel.getByRole('alert')).toContainText('Appointment lookup timed out');
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue(code);
  await expect(field).toBeFocused();
  await expect(panel.getByRole('button',{name:'Start appointment'})).toHaveCount(0);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===390&&!replace)await panel.getByRole('alert').screenshot({path:info.outputPath('reception-preview-recovery.png'),animations:'disabled'});
  try {
    if(replace){
      await field.fill(other);
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport();
      await expect(panel.getByRole('heading',{name:'Synthetic consultation'})).toHaveCount(0);
    }
    expect(previews).toBe(1);
    await field.press('Enter');
    const current=panel.getByRole('heading',{name:'Synthetic consultation'});
    await expect(current).toBeFocused();
    await expect(current).toBeInViewport();
    release();
    await expect.poll(()=>firstFinished).toBe(true);
    await expect(current).toBeFocused();
    await expect(current).toBeInViewport();
    await expect(panel.getByText('Late obsolete result')).toHaveCount(0);
    expect(previews).toBe(2);
    expect(writes).toBe(0);
  } finally {
    release();
    await page.unrouteAll({behavior:'wait'});
  }
});
