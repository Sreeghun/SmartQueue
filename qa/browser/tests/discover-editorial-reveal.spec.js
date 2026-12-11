import {expect,test} from '@playwright/test';

const start='2026-12-12T10:00:00Z',end='2026-12-12T10:30:00Z';
const fixture=Array.from({length:12},(_,index)=>({
  id:'discover-editorial-'+index,tenant_id:'31883db4-e390-4d0c-9b74-20bee9a960'+(10+index),
  business:'Synthetic Studio '+String(index).padStart(2,'0'),category:'salon',timezone:'UTC',
  service:'Signature haircut',professional:'Sample stylist',specialty:'Styling',starts_at:start,ends_at:end,estimated_start:start,
  estimated_finish:end,upper_finish:end,available:true,published:true,allocation:'appointment',duration_min:30,buffer_min:0,
}));

async function setup(page){
  await page.clock.setFixedTime(new Date('2026-12-10T10:00:00Z'));
  await page.route('**/api/v1/**',route=>new URL(route.request().url()).pathname.endsWith('/schedule/catalog')
    ?route.fulfill({json:fixture}):route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}}));
  await page.goto('/book');
  const card=page.locator('#discover .wf-business').last();
  await expect(card.getByRole('heading')).toBeVisible();
  return card;
}
const art=card=>card.locator('.wf-editorial-art');
const animation=element=>element.evaluate(node=>getComputedStyle(node).animationName);
const scrollToCard=card=>card.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));

for(const width of [320,390,1280]){
  test(`Discover soft reveal stays decorative and runs once at ${width}px`,async({page},info)=>{
    await page.setViewportSize({width,height:800});
    await page.emulateMedia({reducedMotion:'no-preference'});
    const card=await setup(page);
    if(width<400)await page.addStyleTag({content:'html {font-size:125% !important;}'});
    const cta=card.getByRole('button',{name:'Explore availability'});
    await expect(cta).toBeEnabled();
    expect(await animation(art(card))).toBe('none');
    expect(await art(card).evaluate(node=>getComputedStyle(node).opacity)).toBe('1');
    await art(card).evaluate(node=>node.addEventListener('animationstart',()=>{
      node.dataset.arrivals=String(Number(node.dataset.arrivals??0)+1);
    }));
    const position=()=>cta.evaluate(node=>{
      const rect=node.getBoundingClientRect();
      return [Math.round(rect.x+scrollX),Math.round(rect.y+scrollY),Math.round(rect.width),Math.round(rect.height)];
    });
    const before=await position();
    await scrollToCard(card);
    await expect(art(card)).toHaveAttribute('data-arrivals','1');
    await expect(card).toHaveAttribute('data-discover-revealed','true');
    expect(await animation(card.getByRole('heading').locator('span'))).toContain('discover-arrival');
    expect(await animation(cta)).toBe('none');
    expect(await position()).toEqual(before);
    await cta.focus();
    await expect(cta).toBeFocused();
    expect(await animation(art(card))).toBe('none');
    await cta.blur();
    await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
    await scrollToCard(card);
    await expect(art(card)).toHaveAttribute('data-arrivals','1');
    expect(await animation(art(card))).toBe('none');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===390)await card.screenshot({path:info.outputPath('discover-editorial-static-result.png'),animations:'disabled'});
  });
}

for(const fallback of ['reduced motion','no observer']){
  test(`Discover remains still and actionable with ${fallback}`,async({page})=>{
    if(fallback==='reduced motion')await page.emulateMedia({reducedMotion:'reduce'});
    else await page.addInitScript(()=>{window.IntersectionObserver=undefined;});
    const card=await setup(page);
    await scrollToCard(card);
    expect(await animation(art(card))).toBe('none');
    const cta=card.getByRole('button',{name:'Explore availability'});
    await cta.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog',{name:'Book your visit'})).toBeVisible();
  });
}
