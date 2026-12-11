import {expect,test} from '@playwright/test';
import {createRequire} from 'node:module';

const requireWeb=createRequire(new URL('../../../apps/web/package.json',import.meta.url));
const qrFactory=requireWeb('qrcode-generator');
const code='Appointment '+'w'.repeat(43);
const unrelated='https://example.invalid/unrelated-ticket-should-not-render';
const matrix=(value)=>{
  const qr=qrFactory(0,'M');
  qr.addData(value);
  qr.make();
  return Array.from({length:qr.getModuleCount()},(_,row)=>Array.from({length:qr.getModuleCount()},(_,column)=>qr.isDark(row,column)));
};
for(const width of [320,390,1280])test(`reception recognizes another QR without sending it and recovers live at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(({wrong,right})=>{
    window.appointmentFrame=wrong;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async options=>{
      if(options.audio!==false)throw Error('Audio is unnecessary');
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=320;
      const ctx=canvas.getContext('2d');
      const paint=()=>{
        const frame=window.appointmentFrame;
        const size=Math.floor(canvas.width/(frame.length+8));
        ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle='black';
        frame.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)ctx.fillRect((x+4)*size,(y+4)*size,size,size);}));
      };
      paint();
      const stream=canvas.captureStream(8);
      window.appointmentTrack=stream.getVideoTracks()[0];
      const timer=setInterval(()=>window.appointmentTrack.readyState==='ended'?clearInterval(timer):paint(),100);
      window.useCorrectAppointmentFrame=()=>{window.appointmentFrame=right;};
      return stream;
    }});
  },{wrong:matrix(unrelated),right:matrix(code)});
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:{session_id:'synthetic-session',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true}});
    if(path==='/tenants')return route.fulfill({json:{items:[{id:'synthetic-studio',name:'Synthetic studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'}]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/appointment-check-in/preview'){
      reads.push(req.postDataJSON());
      return route.fulfill({json:{service:'Synthetic consultation',token_number:18,starts_at:'2099-12-31T08:00:00Z',timezone:'Asia/Kolkata'}});
    }
    if(req.method()!=='GET')writes.push(req.postDataJSON());
    return route.fulfill({json:[]});
  });
  await page.goto('/operations?tab=reception');
  if(width<500)await page.addStyleTag({content:'html{font-size:150%!important}'});
  const panel=page.getByRole('region',{name:'Appointment QR at reception'});
  const open=panel.getByRole('button',{name:'Open camera'});
  const close=panel.getByRole('button',{name:'Close camera'});
  const skip=page.getByRole('link',{name:'Skip to main content'});
  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(skip).toHaveCSS('clip-path','none');
  await open.focus();
  await expect(skip).toHaveCSS('clip-path','inset(50%)');
  await page.keyboard.press('Enter');
  await expect(close).toBeFocused();
  const wrong=panel.getByRole('status').filter({hasText:'That wasn’t an appointment QR.'});
  await expect(wrong).toBeVisible();
  await expect(panel.getByText(unrelated)).toHaveCount(0);
  expect(reads).toEqual([]);
  expect(writes).toEqual([]);
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  if(width===390)await panel.screenshot({path:info.outputPath('reception-wrong-qr-synthetic.png'),animations:'disabled'});
  await page.evaluate(()=>window.useCorrectAppointmentFrame());
  await expect(panel.getByRole('heading',{name:'Synthetic consultation'})).toBeFocused();
  await expect(wrong).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>window.appointmentTrack.readyState)).toBe('ended');
  expect(reads).toEqual([{code}]);
  expect(writes).toEqual([]);
});
