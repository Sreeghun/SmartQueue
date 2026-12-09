import {expect,test} from '@playwright/test';

const id='31883db4-e390-4d0c-9b74-20bee9a960ff';
const a='38cf6bda-93f9-464c-bd27-3f9a6c97feb0', b='38cf6bda-93f9-464c-bd27-3f9a6c97feb1';
const prefix='/api/v1/businesses/'+id+'/test-gallery';
const profile={id,name:'Synthetic gallery studio',category:'salon',description:'Test fixture only.',locality:'Sample district',timezone:'UTC',rating:null,rating_count:0};
const pngs={[a]:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEgAAAAwCAIAAAA9/qu8AAABKElEQVR42u2ZSw7CMAxEmxE3QVwLiUOwY4PEjhuw5F7chW0U2sQN/iWyd1UbZ16dzzRNp+NlmTGwTBoBFmABFmABlsdBs7Pr+ZZfPt8Pub6SzgZdICngwZaqedcvGEW3BFusimLlEipaVCzAAsw9GMvmy75Ng4VKaJM1A8t5ttgopZBwVRpzrK5byCv2m+DVEtVVDuDu9d26xlA0cesu5pgHNgiJNmfDcKXgB9tLZfsWIKqSkW1vKhdHAxLGDQriTOoG/wtGIYCoBzpU3XlWG1KyQa1WHdkqTZrZYDioRLNBeWrxHshVnsEQC0bHk9CnauZnEQDnBenOBqtBuNURl3eD4dT67e4fAUVb2C4YlHOuvmwY7kOLyAYnUtiNcnrdP8uMET8lRosvMxp5usLaGdMAAAAASUVORK5CYII=','base64'),[b]:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEgAAAAwCAIAAAA9/qu8AAABKElEQVR42u2Zyw3CMBBE4xEt0AlXukGiAS70QAMIGqIrrpZJ7I3Zn63dW5R4PS/rz8RJx/NpmTGwTBoBFmABFmABlsdBs7PL45pfvm9Pub6SzgZdICngwZaqedcvGEW3BFusimLlEipaVCzAAsw9GMvmy75Ng4VKaJM1A8t5ttgopZBwVRpzrK5byCv2m+DVEtVVDuDu9d26xlA0cesu5pgHNgiJNmfDcKXgB9tLZfsWIKqSkW1vKhdHAxLGDQriTOoG/wtGIYCoBzpU3XlWG1KyQa1WHdkqTZrZYDioRLNBeWrxHshVnsEQC0bHk9CnauZnEQDnBenOBqtBuNURl3eD4dT67e4fAUVb2C4YlHOuvmwY7kOLyAYnUtiNcrp/XsuMET8lRosvcA57E/kDMHQAAAAASUVORK5CYII=','base64')};
test.use({viewport:{width:390,height:844},reducedMotion:'reduce'});

async function setup(page,{list=()=>[b,a].map(media_id=>({media_id})),bytes=()=>200}={}){
  const requested=[];
  await page.context().addCookies([{name:'test-session-cookie',value:'not-for-gallery',url:'http://127.0.0.1:3198'}]);
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path.endsWith('/profile'))return route.fulfill({json:profile});
    if(path.endsWith('/branches')||path.endsWith('/catalog'))return route.fulfill({json:[]});
    if(path===prefix||path.startsWith(prefix+'/')){
      const headers=await req.allHeaders();
      expect(headers.cookie).toBeUndefined();
      expect(headers['x-winterfell-session']).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      expect(req.method()).toBe('GET');
      requested.push(path);
      if(path===prefix){
        const result=list();
        return typeof result==='number'?route.fulfill({status:result,json:{}}):route.fulfill({json:result});
      }
      const media=path.split('/').at(-1);
      const code=bytes(media);
      if(code!==200)return route.fulfill({status:code,json:{}});
      return route.fulfill({contentType:'image/png',body:pngs[media]});
    }
    return route.fulfill({status:404,json:{}});
  });
  await page.goto('/business/'+id);
  await expect(page.getByRole('heading',{name:profile.name})).toBeVisible();
  return requested;
}

test('public gallery route respects the frontend opt-in',async({page})=>{
  const requested=await setup(page);
  const panel=page.getByRole('region',{name:'Business photos'});
  if(process.env.SMARTQUEUE_TEST_GALLERY_UI==='1')await expect(panel.getByRole('img')).toHaveCount(2);
  else{
    await expect(page.getByRole('link',{name:'Go to appointment booking'})).toBeVisible();
    await expect(panel).toHaveCount(0);
    expect(requested).toEqual([]);
  }
});

test.describe('approved test gallery',()=>{
  test.skip(process.env.SMARTQUEUE_TEST_GALLERY_UI!=='1','Requires loopback test gallery flag');
  test('shows images in the published order and clears revoked content on refresh',async({page})=>{
    await page.clock.install();
    let ids=[b,a];
    const calls=await setup(page,{list:()=>ids.map(media_id=>({media_id}))});
    const panel=page.getByRole('region',{name:'Business photos'});
    await expect(panel.getByRole('img')).toHaveCount(2);
    await expect.poll(()=>panel.getByRole('img').evaluateAll(imgs=>imgs.every(img=>img.complete&&img.naturalWidth===72))).toBe(true);
    expect(calls).toEqual([prefix,prefix+'/'+b,prefix+'/'+a]);
    if(process.env.WINTERFELL_PUBLIC_GALLERY_SCREENSHOT)await panel.screenshot({path:process.env.WINTERFELL_PUBLIC_GALLERY_SCREENSHOT,animations:'disabled'});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    ids=[];
    await page.clock.fastForward(31000);
    await expect(panel).toHaveCount(0);
    expect(calls.at(-1)).toBe(prefix);
    await expect(page.getByRole('link',{name:'Go to appointment booking'})).toBeVisible();
  });

  test('fails closed on unsafe manifest IDs, duplicate IDs and disabled API',async({page})=>{
    for(const list of [
      ()=>[{media_id:'https://example.org/unsafe.png'}],
      ()=>[{media_id:a},{media_id:a}],
      ()=>404,
    ]){
      const calls=await setup(page,{list});
      await expect.poll(()=>calls.length).toBe(1);
      await expect(page.getByRole('region',{name:'Business photos'})).toHaveCount(0);
      await page.unrouteAll();
    }
  });

  test('a revoked or unavailable derivative is never rendered as a broken image',async({page})=>{
    const calls=await setup(page,{bytes:id=>id===b?404:200});
    const panel=page.getByRole('region',{name:'Business photos'});
    await expect(panel.getByRole('img',{name:'Business gallery photo 2'})).toBeVisible();
    await expect(panel.getByRole('img',{name:'Business gallery photo 1'})).toHaveCount(0);
    expect(calls).toEqual([prefix,prefix+'/'+b,prefix+'/'+a]);
  });
});
