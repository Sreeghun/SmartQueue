import { expect, test } from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff';
const business={id,name:'Sample saved studio',category:'salon',description:'Demo.',locality:'Hanamkonda',timezone:'Asia/Kolkata',rating:null,rating_count:0};

async function setup(page,{signedIn=true}={}){
  let saved=false;
  let privateReads=0;
  const writes=[];
  const expires_at=new Date(Date.now()+3600000).toISOString();
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    const session=req.headers()['x-winterfell-session'];
    if(path==='/api/v1/auth/web/session')return signedIn
      ?route.fulfill({json:{session_id:'saved-session',user_id:'saved-user',expires_at,can_use_operations:false,can_use_queue:false}})
      :route.fulfill({status:401,json:{}});
    if(path==='/api/v1/account/favorites'){
      privateReads++;
      expect(session).toBe('saved-session');
      return route.fulfill({json:saved?[business]:[]});
    }
    if(path.startsWith('/api/v1/account/favorites/')){
      expect(req.method()).toBe('POST');
      expect(session).toBe('saved-session');
      expect(path).toBe('/api/v1/account/favorites/'+id);
      ({saved}=req.postDataJSON());
      writes.push(saved);
      return route.fulfill({json:{saved}});
    }
    if(path==='/api/v1/businesses/'+id+'/profile'){
      expect(session).toBeUndefined();
      return route.fulfill({json:business});
    }
    if(path==='/api/v1/schedule/catalog'||path.endsWith('/branches')||path.endsWith('/auth/web/sessions')||path.endsWith('/account/invitations'))
      return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  return {writes,reads:()=>privateReads};
}

test.use({viewport:{width:390,height:844},reducedMotion:'reduce'});

test('save a public profile, reopen it from the account, and remove it explicitly',async({page})=>{
  const {writes}=await setup(page);
  await page.goto('/business/'+id);
  await expect(page.getByRole('heading',{name:business.name})).toBeVisible();
  await page.getByRole('button',{name:'Save business',exact:true}).click();
  await expect(page.getByText('Business saved.',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'View saved businesses'}).click();
  const saved=page.getByRole('region',{name:'Saved businesses'});
  const reopen=saved.getByRole('link',{name:'Open '+business.name+' profile'});
  await expect(reopen).toHaveAttribute('href','/business/'+id);
  await reopen.click();
  await expect(page.getByRole('button',{name:'Remove saved business',exact:true})).toBeVisible();
  expect(writes).toEqual([true]);
  await page.getByRole('button',{name:'Remove saved business',exact:true}).click();
  await expect(page.getByText('Business removed from your saved list.',{exact:true})).toBeVisible();
  expect(writes).toEqual([true,false]);
});

test('public profile does not load private favorites for a signed-out visitor',async({page})=>{
  const {writes,reads}=await setup(page,{signedIn:false});
  await page.goto('/business/'+id);
  await expect(page.getByRole('heading',{name:business.name})).toBeVisible();
  await expect(page.getByRole('status').filter({hasText:'No available appointments are currently published.'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Save business',exact:true})).toHaveCount(0);
  expect(reads()).toBe(0);
  expect(writes).toEqual([]);
});
