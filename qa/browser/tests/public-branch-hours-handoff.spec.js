import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff',name='North Studio';
const starts_at='2026-12-14T00:30:00Z';
const profile={id,name:'Studio directory',category:'salon',description:'Synthetic profile',locality:'',timezone:'Asia/Kolkata',rating:null,rating_count:0};
const slot={id:'slot',tenant_id:id,service:'Sample consultation',professional:'Sample stylist',
  branch_name:name,timezone:profile.timezone,starts_at,allocation:'appointment',available:true,published:true};

for(const [width,zoom,withHours] of [[320,175,true],[390,175,true],[1280,150,false]])test(`branch hours lead to the existing appointment preview at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2026-12-11T10:00:00Z'));
  const reads=[],writes=[];
  await page.route('**/api/v1/**',route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(req.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    if(path.endsWith('/profile'))return route.fulfill({json:profile});
    if(path.endsWith('/branches'))return route.fulfill({json:[{
      name,timezone:'America/Los_Angeles',next_appointment:starts_at,
      opening_hours:withHours?[{weekday:6,opens_at:'22:00',closes_at:'02:00'}]:[],
    }]});
    if(path.endsWith('/schedule/catalog')){reads.push(url.search);return route.fulfill({json:[slot]});}
    return route.fulfill({json:[]});
  });
  await page.goto('/business/'+id+'/branches/'+Buffer.from(name).toString('hex'));
  await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
  const hours=page.getByRole('region',{name:'Branch opening hours'});
  const action=hours.getByRole('link',{name:'See appointment times'});
  const availability=page.locator('#branch-appointment-preview');
  await expect(availability.getByText(slot.service,{exact:true})).toBeVisible();
  await expect(hours).toBeVisible();
  if(withHours){
    await expect(hours.getByText('22:00–02:00 (next day)',{exact:true})).toBeVisible();
    await expect(hours.getByText(/These aren’t appointment times/)).toBeVisible();
    await expect(hours.getByText('Closed',{exact:true})).toBeHidden();
  }else await expect(hours.getByText(/hasn’t published opening hours/)).toBeVisible();
  await expect(action).toHaveAttribute('href','#branch-appointment-preview');
  await action.focus();
  await action.scrollIntoViewIfNeeded();
  expect(await action.evaluate(node=>{
    const r=node.getBoundingClientRect(),parent=node.closest('section').getBoundingClientRect();
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=parent.left+4&&r.right<=parent.right-4&&node.contains(hit);
  })).toBe(true);
  if(width===390)await hours.screenshot({path:info.outputPath('branch-hours-availability-handoff.png'),animations:'disabled'});
  const count=reads.length;
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#branch-appointment-preview$/);
  await expect(availability).toBeFocused();
  await expect(availability.getByText('America/Los_Angeles',{exact:true})).toBeVisible();
  // The same instant is December 13 at this branch and December 14 in the booking calendar.
  await expect(availability.locator('time')).toHaveAttribute('datetime',starts_at);
  const handoff=availability.getByText(/Booking opens on 2026-12-14 in the business time zone/);
  await expect(handoff).toContainText('Asia/Kolkata');
  await expect(handoff).toContainText('No time is selected.');
  const booking=availability.getByRole('link',{name:'Go to appointment booking'});
  const query=new URLSearchParams({business:id,day:'2026-12-14',branch:name});
  await expect(booking).toHaveAttribute('href','/book?'+query+'#discover');
  await page.keyboard.press('Tab');
  await expect(booking).toBeFocused();
  await booking.scrollIntoViewIfNeeded();
  expect(await booking.evaluate(node=>{
    const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&node.contains(hit);
  })).toBe(true);
  if(width===390)await availability.screenshot({path:info.outputPath('branch-timezone-handoff.png'),animations:'disabled'});
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(reads).toHaveLength(count);
  expect(writes).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

for(const [width,zoom,moveFocus] of [[320,175,false],[390,175,true],[1280,150,false]])test(`shared branch appointment link respects focus at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:600});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2026-12-11T10:00:00Z'));
  const reads=[],writes=[];
  let allowBranch;
  const gate=new Promise(resolve=>{allowBranch=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(req.method()!=='GET')writes.push(path);
    if(path.endsWith('/auth/web/session'))return route.fulfill({status:401,json:{}});
    if(path.endsWith('/profile'))return route.fulfill({json:profile});
    if(path.endsWith('/branches')){
      reads.push('branch');
      await gate;
      return route.fulfill({json:[{name,timezone:'America/Los_Angeles',next_appointment:starts_at,opening_hours:[]}]});
    }
    if(path.endsWith('/schedule/catalog')){reads.push('times');return route.fulfill({json:[slot]});}
    return route.fulfill({json:[]});
  });
  await page.goto('/business/'+id+'/branches/'+Buffer.from(name).toString('hex')+'#branch-appointment-preview');
  const heading=page.getByRole('heading',{name:'Professionals and services at this branch'});
  const back=page.getByRole('link',{name:'Back to business profile'});
  try{
    await expect(page.getByText('Checking branch availability.',{exact:true})).toBeVisible();
    await expect(heading).toHaveCount(0);
    await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
    if(moveFocus){await back.focus();await expect(back).toBeFocused();}
  }finally{allowBranch();}
  await expect(page.locator('#branch-appointment-preview').getByText(slot.service,{exact:true})).toBeVisible();
  if(moveFocus)await expect(back).toBeFocused();
  else{
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    expect(await heading.evaluate(node=>node.getBoundingClientRect().top>=document.querySelector('header').getBoundingClientRect().bottom+8)).toBe(true);
    if(width===320)await heading.screenshot({path:info.outputPath('branch-appointment-link.png'),animations:'disabled'});
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(reads).toEqual(['branch','times']);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});
