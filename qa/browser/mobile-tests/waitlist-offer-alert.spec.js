import {expect,test} from '@playwright/test';

async function setup(page,{lost=false,invalidRead=null}={}){
  const now=Date.now();
  await page.clock.install({time:new Date(now)});
  const session={access_token:'sample-mobile-offer-token',user_id:'customer',expires_at:new Date(now+3600000).toISOString()};
  const offer={id:'sample-offer',slot_id:'slot',service_id:'service',business:'Sample Studio',service:'Consultation',
    starts_at:new Date(now+3600000).toISOString(),expires_at:new Date(now+40000).toISOString(),
    timezone:'Asia/Kolkata',status:'offered',version:1};
  let reads=0;
  const writes=[];
  const saved={id:'test-booking',token_number:7,status:'confirmed',slot:{...offer,id:'slot',professional:'Sample stylist',
    estimated_finish:new Date(now+5400000).toISOString(),allocation:'appointment',
    ends_at:new Date(now+5400000).toISOString()},source:'self',version:1};
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    if(path==='/api/v1/auth/login')return route.fulfill({json:{challenge_id:'sample-challenge'}});
    if(path==='/api/v1/auth/verify-otp')return route.fulfill({json:session});
    if(path==='/api/v1/auth/logout')return route.fulfill({status:204});
    if(path==='/api/v1/appointment-waitlist/offers'){
      expect(req.headers().authorization).toBe('Bearer '+session.access_token);
      reads++;
      const item=reads===invalidRead?{...offer,timezone:'Invalid/Zone'}:offer;
      return route.fulfill({json:{items:reads>=2&&!writes.length?[item]:[]}});
    }
    if(path===`/api/v1/appointment-waitlist/offers/${offer.id}/accept`){
      expect(req.headers().authorization).toBe('Bearer '+session.access_token);
      writes.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});
      if(lost&&writes.length===1)return route.abort('failed');
      return route.fulfill({status:201,json:saved});
    }
    if(path==='/api/v1/schedule/catalog'||path==='/api/v1/schedule/bookings'||path==='/api/v1/account/favorites'
      ||path==='/api/v1/schedule/reschedule-proposals')return route.fulfill({json:[]});
    return route.fulfill({json:{items:[]}});
  });
  await page.goto('/');
  await page.getByRole('tab',{name:'Profile'}).click();
  await page.getByRole('textbox',{name:'Email',exact:true}).fill('test@example.com');
  await page.getByRole('button',{name:'Request code',exact:true}).click();
  await page.getByRole('textbox',{name:'Six-digit verification code',exact:true}).fill('123456');
  await page.getByRole('button',{name:'Verify',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Explore'}).click();
  await expect.poll(()=>reads).toBe(1);
  return {reads:()=>reads,writes};
}

test('mobile Explore surfaces a new offer and does not book when opening it',async({page},info)=>{
  const model=await setup(page);
  await expect(page.getByText('You have an appointment offer.')).toHaveCount(0);
  await page.getByRole('tab',{name:'Home'}).click();
  await page.clock.fastForward(21000);
  expect(model.reads()).toBe(1);
  await page.getByRole('tab',{name:'Explore'}).click();
  await expect(page.getByText('You have an appointment offer.')).toBeVisible();
  await page.screenshot({path:info.outputPath('winterfell-mobile-waitlist-offer.png'),animations:'disabled'});
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(page.getByRole('button',{name:'Review offer for Consultation'})).toBeVisible();
  await page.getByRole('button',{name:'Review offer for Consultation'}).click();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toBeVisible();
  expect(model.writes).toEqual([]);
  await page.clock.fastForward(21000);
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toHaveCount(0);
  await expect(page.getByText('Expired',{exact:true})).toBeVisible();
  expect(model.writes).toEqual([]);
});

test('mobile keeps an uncertain acceptance bound to the same request after expiry',async({page})=>{
  const model=await setup(page,{lost:true});
  await page.clock.fastForward(21000);
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await page.getByRole('button',{name:'Review offer for Consultation'}).click();
  await page.getByRole('button',{name:'Confirm appointment for Consultation'}).click();
  await expect(page.getByRole('button',{name:'Check acceptance'})).toBeVisible();
  expect(model.writes).toHaveLength(1);
  await page.clock.fastForward(22000);
  await expect(page.getByRole('button',{name:'Check acceptance'})).toBeVisible();
  await page.getByRole('button',{name:'Check acceptance'}).click();
  await expect(page.getByText('Appointment confirmed. Check My Token for your booking.')).toBeVisible();
  expect(model.writes).toHaveLength(2);
  expect(model.writes[0].key).toBeTruthy();
  expect(model.writes[0]).toEqual(model.writes[1]);
});

test('mobile Updates shows an eligible offer and opens Explore review without booking',async({page},info)=>{
  const model=await setup(page);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await expect(page.getByText('You have an appointment offer.')).toBeVisible();
  await page.screenshot({path:info.outputPath('mobile-updates-appointment-offer.png'),animations:'disabled'});
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(page.getByText('Discover your next visit',{exact:true})).toBeVisible();
  const review=page.getByRole('button',{name:'Review offer for Consultation'});
  await review.click();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toBeVisible();
  expect(model.writes).toEqual([]);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await page.getByRole('button',{name:'See appointment offers'}).click();
  await expect(review).toBeVisible();
  await expect(page.getByRole('button',{name:'Confirm appointment for Consultation'})).toHaveCount(0);
  await page.getByRole('tab',{name:'Notifications'}).click();
  await page.clock.fastForward(42000);
  await expect(page.getByText('You have an appointment offer.')).toHaveCount(0);
  expect(model.writes).toEqual([]);
});

test('mobile Updates omits malformed offer snapshots and recovers on the next read',async({page})=>{
  const model=await setup(page,{invalidRead:2});
  await page.getByRole('tab',{name:'Notifications'}).click();
  await expect.poll(()=>model.reads()).toBe(2);
  await expect(page.getByRole('button',{name:'See appointment offers'})).toHaveCount(0);
  await page.clock.fastForward(21000);
  await expect(page.getByRole('button',{name:'See appointment offers'})).toBeVisible();
  expect(model.writes).toEqual([]);
});
