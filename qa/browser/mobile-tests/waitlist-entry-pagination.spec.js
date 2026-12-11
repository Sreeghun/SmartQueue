import {randomUUID} from 'node:crypto';
import {expect,test} from '@playwright/test';

for(const width of [320,390])test(`mobile waitlist retries older entries and preserves focus at ${width}px`,async({page},info)=>{
  await page.setViewportSize({width,height:700});
  const token='mobile-entry-pagination-token';
  const first={id:randomUUID(),service_id:randomUUID(),business:'First Business',service:'Consultation',day:'2027-01-02',status:'waiting',version:1};
  const older={...first,id:randomUUID(),business:'Earlier Business',status:'expired'};
  const calls=[];
  let cancelled=false;
  let release;
  const held=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/v1/**',async route=>{
    const request=route.request();
    const {pathname,searchParams}=new URL(request.url());
    if(pathname==='/api/v1/auth/login')return route.fulfill({json:{challenge_id:'test-challenge'}});
    if(pathname==='/api/v1/auth/verify-otp')return route.fulfill({json:{access_token:token,user_id:'customer',
      expires_at:new Date(Date.now()+3600000).toISOString()}});
    if(pathname==='/api/v1/appointment-waitlist'){
      expect(request.headers().authorization).toBe('Bearer '+token);
      expect(searchParams.get('limit')).toBe('25');
      const after=searchParams.get('after');
      calls.push(after);
      if(after){
        expect(after).toBe(first.id);
        if(calls.length===2)return route.fulfill({status:503,json:{detail:'Retry in fixture'}});
        await held;
        return route.fulfill({json:{items:[first,older],next_after:null}});
      }
      return route.fulfill({json:cancelled
        ?{items:[{...first,status:'cancelled',version:2}],next_after:null}
        :{items:[first],next_after:first.id}});
    }
    if(pathname===`/api/v1/appointment-waitlist/${first.id}/cancel`){
      expect(request.method()).toBe('PATCH');
      expect(request.headers().authorization).toBe('Bearer '+token);
      expect(request.postDataJSON()).toEqual({expected_version:1});
      cancelled=true;
      return route.fulfill({json:{...first,status:'cancelled',version:2}});
    }
    if(['/api/v1/schedule/catalog','/api/v1/schedule/bookings','/api/v1/account/favorites','/api/v1/schedule/reschedule-proposals'].includes(pathname))
      return route.fulfill({json:[]});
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
  await page.getByRole('button',{name:'Open appointment waitlist'}).click();
  await page.addStyleTag({content:'html{font-size:150% !important}'});
  const load=page.getByRole('button',{name:'Load older waitlist entries'});
  const firstLabel=page.getByText('First Business / Consultation',{exact:true});
  const olderLabel=page.getByText('Earlier Business / Consultation',{exact:true});
  await load.click();
  await expect(page.getByText('Could not reach the waitlist. Try again.')).toBeVisible();
  await expect(firstLabel).toBeVisible();
  const entries=page.getByRole('heading',{name:'Your waitlist entries'});
  const toggle=page.getByRole('button',{name:'Hide appointment waitlist'});
  await load.focus();
  await page.keyboard.press('Enter');
  await expect.poll(()=>calls).toEqual([null,first.id,first.id]);
  if(width===390)await toggle.focus();
  release();
  await expect(olderLabel).toBeVisible();
  await expect(firstLabel).toHaveCount(1);
  await expect(load).toHaveCount(0);
  await expect(width===320?entries:toggle).toBeFocused();
  await expect(width===320?entries:toggle).toBeInViewport();
  if(width===320)await page.screenshot({path:info.outputPath('winterfell-waitlist-last-page-focus.png'),animations:'disabled'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.getByRole('button',{name:/Cancel waitlist entry for Consultation/}).click();
  await page.getByRole('button',{name:'Confirm waitlist cancellation',exact:true}).click();
  await expect(page.getByText('Waitlist entry cancelled.')).toBeVisible();
  await expect(olderLabel).toHaveCount(0);
  await expect.poll(()=>calls).toEqual([null,first.id,first.id,null]);
});
