import {expect,test} from '@playwright/test';

const overviewEndpoint='/api/v1/platform/admin/overview',endpoint='/api/v1/platform/admin/businesses';
const session=id=>({session_id:id,user_id:'synthetic-operator',expires_at:'2099-01-01T00:00:00Z',can_use_operations:false,can_use_queue:false});
const aggregate={registeredBusinesses:2,verification:{verified:1,pending:1,rejected:0,notSubmitted:0},registrationTrend:[],subscriptions:null};
const row=(name,verification)=>({name,verification,category:'Sample category',registeredAt:'2030-01-07T13:00:00Z',privateDetail:'DO NOT DISPLAY FIXTURE DETAIL'});
const pageOf=(items,nextCursor=null)=>({json:{items,nextCursor}});

async function layout(page,reply,options={}){
  const reads=[],writes=[];
  await page.route('**/api/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()!=='GET')writes.push(url.pathname);
    if(url.pathname==='/api/v1/auth/web/session')return route.fulfill({json:options.sessionRef?.value??session('directory-admin')});
    if(url.pathname===overviewEndpoint)return route.fulfill(options.noOverview?{status:403,json:{}}:{json:aggregate});
    if(url.pathname===endpoint){
      const fields=Object.fromEntries(url.searchParams);
      const ref=request.headers()['x-winterfell-session'];
      reads.push({fields,ref});
      expect(request.method()).toBe('GET');
      expect(request.headers()['x-tenant-id']).toBeUndefined();
      expect(fields.limit).toBe('20');
      expect(url.origin).toBe(new URL(page.url()).origin);
      return route.fulfill(await reply(fields,reads.length)).catch(()=>{});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/platform-admin');
  return {reads,writes,directory:page.getByRole('region',{name:'Verification directory'})};
}

for(const [width,zoom] of [[320,150],[390,150],[1280,100]])test(`explicit directory filtering and cursor paging preserve scope and layout at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:1000});
  await page.emulateMedia({reducedMotion:'reduce'});
  const long='SampleStudio'.repeat(12);
  const {directory,reads,writes}=await layout(page,(query,index)=>{
    if(index===1)return pageOf([row(long,'verified')]);
    if(index===2)return pageOf([row('Sample verified studio','verified')],'test_cursor-2==');
    if(index===3)return pageOf([row('Sample page two','verified')]);
    return pageOf([]);
  },{noOverview:width===320});
  await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
  if(width===320)await expect(page.getByRole('main').getByRole('alert')).toHaveText('This account does not have access to platform administration.');
  else await expect(page.getByRole('region',{name:'Business insights'})).toBeVisible();
  const all=directory.getByRole('button',{name:'All businesses',exact:true});
  const verified=directory.getByRole('button',{name:'Verified in test',exact:true});
  const pending=directory.getByRole('button',{name:'Awaiting verification',exact:true});
  await expect(all).toBeVisible();
  expect(reads).toEqual([]);
  await all.focus();
  await page.keyboard.press('Enter');
  await expect(directory.getByRole('heading',{name:'All businesses',exact:true})).toBeFocused();
  await expect(directory.getByText(long,{exact:true})).toBeVisible();
  const details=directory.locator('summary').filter({hasText:long});
  await expect(directory.getByText('Registered (UTC)')).toBeHidden();
  await details.focus();
  await page.keyboard.press('Space');
  await expect(details).toBeFocused();
  await expect(directory.getByText('Registered (UTC)')).toBeVisible();
  await expect(directory.getByText('Sample category')).toBeVisible();
  await expect(directory.getByText('DO NOT DISPLAY FIXTURE DETAIL')).toHaveCount(0);
  expect(reads).toHaveLength(1);
  expect(await directory.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect((await verified.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await verified.focus();
  await page.keyboard.press('Enter');
  await expect(directory.getByText('Sample verified studio',{exact:true})).toBeVisible();
  await expect(verified).toBeFocused();
  await expect(directory.getByText(long,{exact:true})).toHaveCount(0);
  const next=directory.getByRole('button',{name:'Next page'});
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(directory.getByText('Sample page two',{exact:true})).toBeVisible();
  await expect(directory.getByRole('status')).toHaveText('1 business on page 2.');
  await expect(directory.getByRole('heading',{name:'Verified in test',exact:true})).toBeFocused();
  await expect(next).toBeDisabled();
  if(width===390){
    await directory.locator('summary').click();
    await page.addStyleTag({content:'body::before{content:"Synthetic fixture — no live business data";display:block;color:white;background:#201829;padding:.5rem 4vw}'});
    await page.screenshot({path:info.outputPath('platform-admin-directory-synthetic-mobile.png'),animations:'disabled'});
  }
  await pending.click();
  await expect(directory.getByRole('status')).toHaveText('No businesses match this filter.');
  await expect(directory.getByText('Sample page two',{exact:true})).toHaveCount(0);
  await directory.getByRole('button',{name:'Close list'}).click();
  await expect(all).toBeFocused();
  expect(reads.map(read=>read.fields)).toEqual([{limit:'20'},{limit:'20',status:'verified'},
    {limit:'20',status:'verified',cursor:'test_cursor-2=='},{limit:'20',status:'pending'}]);
  expect(reads.every(read=>read.ref==='directory-admin')).toBe(true);
  expect(writes).toEqual([]);
});

test('directory drops stale verified names after refresh failure and does not reuse an old session response',async({page})=>{
  const authority={value:session('old-admin')};
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  const {directory,reads,writes}=await layout(page,(_query,index)=>{
    if(index===1)return pageOf([row('Previous synthetic business','verified')]);
    if(index===2)return {status:403,json:{message:'Private server denial text'}};
    if(index===3)return held;
    return {status:403,json:{}};
  },{sessionRef:authority});
  await directory.getByRole('button',{name:'All businesses',exact:true}).click();
  await expect(directory.getByText('Previous synthetic business')).toBeVisible();
  await directory.getByRole('button',{name:'Refresh list'}).click();
  await expect(directory.getByRole('alert')).toHaveText('This account cannot view the verification directory.');
  await expect(directory.getByText('Previous synthetic business')).toHaveCount(0);
  await expect(directory.getByText('Private server denial text')).toHaveCount(0);
  await directory.getByRole('button',{name:'Refresh list'}).click();
  await expect.poll(()=>reads.length).toBe(3);
  const abort=page.waitForEvent('requestfailed',{predicate:request=>new URL(request.url()).pathname===endpoint});
  authority.value=session('new-admin');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await abort;
  release(pageOf([row('Late old session name','verified')]));
  await expect(directory.getByText('Late old session name')).toHaveCount(0);
  await directory.getByRole('button',{name:'All businesses',exact:true}).click();
  await expect(directory.getByRole('alert')).toHaveText('This account cannot view the verification directory.');
  expect(reads.map(read=>read.ref)).toEqual(['old-admin','old-admin','old-admin','new-admin']);
  expect(writes).toEqual([]);
});

test('an open directory drops names while hidden and checks authorization again on return',async({page})=>{
  const {directory,reads,writes}=await layout(page,(_query,index)=>index===1
    ?pageOf([row('Previous visible business','verified')]):{status:403,json:{}});
  await directory.getByRole('button',{name:'All businesses',exact:true}).click();
  await expect(directory.getByText('Previous visible business')).toBeVisible();
  await directory.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(directory.getByText('Registered (UTC)')).toBeVisible();
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(directory.getByText('Previous visible business')).toHaveCount(0);
  expect(reads).toHaveLength(1);
  await expect(directory.getByRole('heading',{name:'All businesses'})).toBeFocused();
  await expect(directory.getByText('Registered (UTC)')).toHaveCount(0);
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(directory.getByRole('alert')).toHaveText('This account cannot view the verification directory.');
  await expect(directory.getByText('Previous visible business')).toHaveCount(0);
  expect(reads).toHaveLength(2);
  expect(writes).toEqual([]);
});


test('an expired next-page cursor requires returning to the first page',async({page})=>{
  const {directory,reads}=await layout(page,(_query,index)=>index===2
    ?{status:422,json:{code:'INVALID_CURSOR'}}
    :pageOf([row('First page studio','verified')],'padded_cursor=='));
  await directory.getByRole('button',{name:'All businesses',exact:true}).click();
  await expect(directory.getByText('First page studio')).toBeVisible();
  await directory.getByRole('button',{name:'Next page'}).click();
  await expect(directory.getByRole('alert')).toHaveText('This list page expired or changed. Return to the first page.');
  await expect(directory.getByText('First page studio')).toHaveCount(0);
  await expect(directory.getByRole('button',{name:'Refresh list'})).toBeDisabled();
  await directory.getByRole('button',{name:'First page'}).click();
  await expect(directory.getByText('First page studio')).toBeVisible();
  await expect(directory.getByRole('heading',{name:'All businesses',exact:true})).toBeFocused();
  expect(reads.map(read=>read.fields)).toEqual([{limit:'20'},{limit:'20',cursor:'padded_cursor=='},{limit:'20'}]);
});

test('hiding the directory rescues focus from the private Clear search control',async({page})=>{
  const {directory,reads}=await layout(page,(_query,index)=>index===1
    ?pageOf([row('Previous visible business','verified')]):{status:403,json:{}});
  await directory.getByRole('button',{name:'All businesses',exact:true}).click();
  const find=directory.getByRole('searchbox',{name:'Find on this page'});
  const clear=directory.getByRole('button',{name:'Clear search'});
  await find.fill('Previous');
  await clear.focus();
  await expect(clear).toBeFocused();
  await page.evaluate(()=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(directory.getByRole('heading',{name:'All businesses',exact:true})).toBeFocused();
  await expect(find).toHaveCount(0);
  await expect(directory.getByText('Previous visible business')).toHaveCount(0);
  expect(reads).toHaveLength(1);
});

for(const width of [320,390])test(`previous page reads the visited cursor afresh in the same filter at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({reducedMotion:'reduce'});
  let pageTwoReads=0;
  const {directory,reads,writes}=await layout(page,({status,cursor})=>{
    if(status==='rejected')return pageOf([]);
    if(cursor==='visited_3')return pageOf([row('Synthetic third studio','pending')]);
    if(cursor==='visited_2'){
      pageTwoReads++;
      return pageOf([row(pageTwoReads===1?'Synthetic second studio':'Refreshed second studio','pending')],'visited_3');
    }
    return pageOf([row('Synthetic first studio','pending')],'visited_2');
  });
  await page.addStyleTag({content:'html{font-size:175%!important}'});
  await directory.getByRole('button',{name:'Awaiting verification'}).press('Enter');
  const previous=directory.getByRole('button',{name:'Previous page'});
  const next=directory.getByRole('button',{name:'Next page'});
  await expect(directory.getByText('Synthetic first studio')).toBeVisible();
  await expect(previous).toBeDisabled();
  await next.press('Enter');
  await expect(directory.getByText('Synthetic second studio')).toBeVisible();
  await next.press('Enter');
  await expect(directory.getByText('Synthetic third studio')).toBeVisible();
  if(width===390)await directory.getByRole('group',{name:'Verification list navigation'}).screenshot({
    path:info.outputPath('winterfell-verification-previous-page.png'),animations:'disabled',
  });
  await previous.press('Enter');
  await expect(directory.getByRole('heading',{name:'Awaiting verification',exact:true})).toBeFocused();
  await expect(directory.getByText('Refreshed second studio')).toBeVisible();
  await expect(directory.getByText('Synthetic second studio')).toHaveCount(0);
  await previous.press('Enter');
  await expect(directory.getByText('Synthetic first studio')).toBeVisible();
  await expect(previous).toBeDisabled();
  await directory.getByRole('button',{name:'Rejected in test'}).press('Enter');
  await expect(directory.getByRole('status')).toHaveText('No businesses match this filter.');
  await expect(previous).toBeDisabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect((await previous.boundingBox()).height).toBeGreaterThanOrEqual(44);
  expect(reads.map(({fields})=>fields)).toEqual([
    {limit:'20',status:'pending'},
    {limit:'20',status:'pending',cursor:'visited_2'},
    {limit:'20',status:'pending',cursor:'visited_3'},
    {limit:'20',status:'pending',cursor:'visited_2'},
    {limit:'20',status:'pending'},
    {limit:'20',status:'rejected'},
  ]);
  expect(writes).toEqual([]);
});
