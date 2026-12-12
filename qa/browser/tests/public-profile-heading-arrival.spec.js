import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff';
const profile={id,name:'Synthetic Studio',category:'salon',description:Array(30).fill('Visits by appointment.').join('\n'),locality:'Sample neighborhood',timezone:'UTC',rating:null,rating_count:0};
async function setup(page){
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/profile'))return route.fulfill({json:profile});
    if(path.endsWith('/schedule/catalog')||path.endsWith('/branches'))return route.fulfill({json:[]});
    return route.fulfill({status:401,json:{code:'AUTH_REQUIRED'}});
  });
  await page.goto('/business/'+id);
  const heading=page.getByRole('heading',{name:'Upcoming published times'});
  await expect(heading).toBeVisible();
  const cta=page.getByRole('link',{name:'Browse other appointments'});
  await expect(cta).toHaveAttribute('href','/book#discover');
  return {heading,cta,title:heading.locator('span')};
}
const anim=locator=>locator.evaluate(el=>getComputedStyle(el).animationName);
const scrollToHeading=heading=>heading.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));

for(const width of [320,390,1280])test(`profile title enters without moving booking controls at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:760});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const {heading,cta,title}=await setup(page);
  if(width<400)await page.addStyleTag({content:'html {font-size:125% !important;}'});
  expect(await title.evaluate(el=>getComputedStyle(el).opacity)).toBe('1');
  expect(await anim(title)).toBe('none');
  await title.evaluate(el=>el.addEventListener('animationstart',()=>{el.dataset.count=String(Number(el.dataset.count??0)+1);}));
  const position=()=>cta.evaluate(el=>{
    const b=el.getBoundingClientRect();
    return [Math.round(b.x+scrollX),Math.round(b.y+scrollY),Math.round(b.width),Math.round(b.height)];
  });
  const before=await position();
  await scrollToHeading(heading);
  await expect(title).toHaveAttribute('data-count','1');
  expect(await anim(title)).toContain('profile-heading-arrival');
  expect(await anim(cta)).toBe('none');
  expect(await position()).toEqual(before);
  await cta.focus();
  await expect(cta).toBeFocused();
  expect(await anim(title)).toBe('none');
  await cta.blur();
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await scrollToHeading(heading);
  await expect(title).toHaveAttribute('data-count','1');
  expect(await anim(title)).toBe('none');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if(width===390)await heading.locator('..').screenshot({path:info.outputPath('profile-appointment-section.png'),animations:'disabled'});
});

for(const fallback of ['reduced motion','no observer'])test(`profile headings stay static with ${fallback}`,async({page})=>{
  if(fallback==='reduced motion')await page.emulateMedia({reducedMotion:'reduce'});
  else await page.addInitScript(()=>{window.IntersectionObserver=undefined;});
  const {heading,cta,title}=await setup(page);
  await scrollToHeading(heading);
  expect(await anim(title)).toBe('none');
  expect(await title.evaluate(el=>getComputedStyle(el).opacity)).toBe('1');
  await cta.focus();
  await expect(cta).toBeFocused();
});
