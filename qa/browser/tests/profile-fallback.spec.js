import { test, expect } from '@playwright/test';

test('public profile can recover independently from the customer saved status', async ({ page }) => {
  const session = {session_id:'profile-session',user_id:'profile-customer',
    expires_at:new Date(Date.now()+1800000).toISOString(),can_use_operations:false,can_use_queue:false};
  const profile = {id:'31883db4-e390-4d0c-9b74-20bee9a960ff',name:'Maple Studio',category:'salon',timezone:'Asia/Kolkata',
    description:'Small studio offering appointments.',locality:'North Market',rating:4.5,rating_count:2};
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:profile.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = type => parts.find(value=>value.type===type).value;
  const day = [part('year'),part('month'),part('day')].join('-');
  const starts = day+'T10:00:00Z', ends = day+'T10:30:00Z';
  const slot = {id:'profile-slot',tenant_id:profile.id,professional_id:'profile-professional',service_id:'profile-service',
    business:profile.name,category:profile.category,timezone:profile.timezone,professional:'Fixture stylist',specialty:'Styling',
    service:'Fixture service',starts_at:starts,ends_at:ends,duration_min:30,buffer_min:0,allocation:'appointment',available:true,
    published:true,estimated_start:starts,estimated_finish:ends,upper_finish:ends};
  let profileReads = 0, savedReads = 0;
  const savedActions = [];
  await page.route('**/api/v1/**', route=>{
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1','');
    const headers = request.headers();
    if(path === '/auth/web/session')return route.fulfill({json:session});
    if(path === '/schedule/catalog')return route.fulfill({json:[slot]});
    if(path === '/schedule/bookings')return route.fulfill({json:[]});
    if(path === '/appointment-waitlist/options' || path === '/appointment-waitlist')return route.fulfill({json:{items:[]}});
    if(path === '/businesses/'+profile.id+'/profile'){
      expect(headers['x-winterfell-session']).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
      profileReads++;
      return profileReads === 1
        ? route.fulfill({status:503,json:{code:'TEMPORARILY_UNAVAILABLE',message:'Unavailable'}})
        : route.fulfill({json:profile});
    }
    if(path === '/account/favorites' || path === '/account/favorites/'+profile.id){
      expect(headers['x-winterfell-session']).toBe(session.session_id);
      expect(headers.authorization).toBeUndefined();
      if(path === '/account/favorites'){
        savedReads++;
        return route.fulfill({json:[{id:profile.id,name:profile.name,category:profile.category}]});
      }
      expect(request.method()).toBe('POST');
      const action = request.postDataJSON();
      savedActions.push(action);
      return route.fulfill({json:action});
    }
    return route.fulfill({status:404,json:{code:'RESOURCE_NOT_FOUND',message:'Unavailable'}});
  });
  await page.goto('/book');
  await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog = page.getByRole('dialog',{name:'Book your visit'});
  await expect(dialog.getByText('Business profile unavailable. You can still check appointment availability.')).toBeVisible();
  await expect(dialog.getByRole('button',{name:/Fixture stylist.*Fixture service/})).toBeVisible();
  await dialog.getByRole('button',{name:'Remove saved business'}).click();
  await expect(dialog.getByText('Business removed from your saved list.')).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Save business',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Retry business profile'}).click();
  await expect(dialog.getByText(profile.description)).toBeVisible();
  await expect(dialog.getByText('North Market (business-provided)',{exact:false})).toBeVisible();
  await expect(dialog.getByText('4.5 out of 5 from 2 verified ratings by customers who completed a booking.')).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Retry business profile'})).toHaveCount(0);
  expect(savedActions).toEqual([{saved:false}]);
  expect(savedReads).toBe(1);
  expect(profileReads).toBe(2);
});
