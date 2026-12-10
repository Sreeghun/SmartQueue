import {mkdir} from 'node:fs/promises';
import {expect,test} from '@playwright/test';

async function stub(page){
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET')writes.push(url.pathname);
    if(url.pathname.endsWith('/schedule/catalog')){
      reads.push(url.searchParams.get('service'));
      return route.fulfill({json:[]});
    }
    return route.fulfill({status:401,json:{code:'SIGN_IN_REQUIRED'}});
  });
  return {reads,writes};
}

test('editorial booking entrance animates once and leads to the existing read-only search',async({page},info)=>{
  const {reads,writes}=await stub(page);
  await page.setViewportSize({width:1360,height:850});
  await page.goto('/book');
  await expect(page.getByRole('heading',{level:1})).toHaveText(/Make time for\s*what matters\./);
  const hero=page.getByRole('region',{name:/Make time/});
  const animation=await hero.locator('.wf-editorial-object').evaluate(node=>{
    const style=getComputedStyle(node);
    return {name:style.animationName,iterations:style.animationIterationCount};
  });
  expect(animation).toEqual({name:'wf-editorial-object-in',iterations:'1'});
  if(process.env.SMARTQUEUE_CAPTURE_MOTION==='1'){
    await mkdir(info.outputPath('motion'),{recursive:true});
    for(let frame=0;frame<=22;frame++){
      await hero.evaluate((node,time)=>{
        for(const animation of node.getAnimations({subtree:true})){
          animation.pause();
          animation.currentTime=time;
        }
      },frame*34);
      await hero.screenshot({path:info.outputPath('motion/frame-'+String(frame).padStart(3,'0')+'.png'),animations:'allow'});
    }
  }
  await page.screenshot({path:info.outputPath('winterfell-editorial-booking-dark.png'),animations:'disabled'});
  const cta=hero.getByRole('link',{name:'Find an appointment'});
  await cta.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#discover$/);
  const filters=page.getByRole('region',{name:'Appointment search'});
  await expect(filters.getByLabel('Search businesses and categories')).toBeVisible();
  await filters.getByLabel('Search by service').fill('Haircut');
  await filters.getByRole('button',{name:'Find service'}).click();
  await expect.poll(()=>reads.at(-1)).toBe('Haircut');
  expect(writes).toEqual([]);
});

test('phone width light theme disables decorative motion when requested',async({page},info)=>{
  await stub(page);
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/book');
  await page.getByRole('button',{name:'Use light mode'}).click();
  await expect(page.locator('.wf-editorial-booking')).toHaveAttribute('data-theme','light');
  await expect(page.locator('.wf-editorial-object')).toHaveCSS('animation-name','none');
  await expect(page.locator('.wf-editorial-intro')).toHaveCSS('animation-name','none');
  const width=await page.evaluate(()=>({page:document.documentElement.scrollWidth,screen:window.innerWidth}));
  expect(width.page).toBeLessThanOrEqual(width.screen);
  await page.screenshot({path:info.outputPath('winterfell-editorial-booking-light-phone.png'),animations:'disabled'});
});
