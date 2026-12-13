import { expect, test } from '@playwright/test';

const day='2030-01-08',business='sample-studio',label='Synthetic Professional One';
const first={id:'first',tenant_id:business,business:'Sample Studio',category:'salon',
  service_id:'consultation',service:'Consultation',professional_id:'sample-professional',professional:label,specialty:'Sample specialty',
  timezone:'Asia/Kolkata',branch_name:'North Sample Branch',allocation:'appointment',available:true,published:true,
  starts_at:day+'T08:00:00Z',ends_at:day+'T08:45:00Z',estimated_start:day+'T08:00:00Z',
  estimated_finish:day+'T08:30:00Z',upper_finish:day+'T08:45:00Z',duration_min:30,buffer_min:15};
const second={...first,id:'second',starts_at:day+'T09:15:00Z',ends_at:day+'T10:00:00Z',
  estimated_start:day+'T09:15:00Z',estimated_finish:day+'T09:45:00Z',upper_finish:day+'T10:00:00Z'};

for(const [width,zoom] of [[320,200],[390,175]])test(`professional labels wrap and clearing the cutoff keeps choices at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2030-01-07T10:00:00Z'));
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET'){writes.push(url.pathname);return route.fulfill({status:405,json:{}});}
    if(url.pathname.endsWith('/schedule/catalog')){
      if(url.searchParams.has('tenant_id'))reads.push(url.searchParams.get('day'));
      return route.fulfill({json:[first,second]});
    }
    if(url.pathname.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    return route.fulfill({json:[]});
  });
  await page.goto('/book');
  await page.getByRole('button',{name:'Explore availability',exact:true}).press('Enter');
  const sheet=page.getByRole('dialog',{name:'Book your visit'});
  const tile=sheet.locator('.wf-professionals').getByRole('button',{name:/Synthetic Professional One.*Sample specialty/});
  await tile.press('Enter');
  await expect(tile).toBeFocused();
  await expect(tile).toHaveAttribute('aria-pressed','true');
  await page.addStyleTag({content:`html { font-size: ${zoom}% !important; }`});
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+'px');
  const geometry=await tile.evaluate(button=>{
    const body=button.closest('.wf-booking-body'),bounds=button.getBoundingClientRect();
    const label=button.querySelector('strong'),style=getComputedStyle(label);
    const range=document.createRange();range.selectNodeContents(label);
    const lines=[...range.getClientRects()];
    return {fontSize:getComputedStyle(document.documentElement).fontSize,
      textContained:lines.every(r=>r.left>=bounds.left-1&&r.right<=bounds.right+1),
      lineCount:lines.length, overflow:body.scrollWidth-body.clientWidth, wrap:style.overflowWrap};
  });
  expect(geometry.fontSize).toBe(16*zoom/100+'px');
  expect(geometry.textContained).toBe(true);
  if(width===320)expect(geometry.lineCount).toBeGreaterThan(1);
  expect(geometry.overflow).toBeLessThanOrEqual(0);

  const cutoff=sheet.getByLabel('Show times estimated to finish by');
  const times=sheet.locator('.wf-time-grid button');
  await expect(times).toHaveCount(2);
  // Exactly 08:45 UTC is 14:15 in Kolkata. The buffered finish is inclusive.
  await cutoff.fill('14:15');
  await expect(times).toHaveCount(1);
  await expect(times.first()).toHaveAttribute('aria-pressed','false');
  await sheet.getByRole('button',{name:'Clear finish-by filter'}).press('Enter');
  await expect(cutoff).toBeFocused();
  await expect(cutoff).toHaveValue('');
  await expect(tile).toHaveAttribute('aria-pressed','true');
  await expect(times).toHaveCount(2);
  expect(await times.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-pressed')))).toEqual(['false','false']);
  await expect(sheet.getByRole('button',{name:'Confirm appointment',exact:true})).toHaveCount(0);
  expect(reads).toEqual([day]);
  expect(writes).toEqual([]);
});
