import {expect, test} from '@playwright/test';

const endpoint='/schedule/reschedule-proposals';
const isMutation=(req)=>req.method()==='POST'&&new URL(req.url()).pathname.includes(endpoint+'/');

function fixture(name, number, day, session) {
  const oldSlot={id:`original-${number}`,tenant_id:'proposal-tenant',service_id:`service-${number}`,
    business:'Proposal demo studio',category:'salon',timezone:'UTC',professional:'Maple Stylist',
    specialty:'Hair',service:name,duration_min:30,buffer_min:0,allocation:'appointment',
    published:true,available:false,starts_at:day+'T10:00:00Z',ends_at:day+'T10:30:00Z',
    estimated_start:day+'T10:00:00Z',estimated_finish:day+'T10:30:00Z',upper_finish:day+'T10:30:00Z'};
  const replacement={...oldSlot,id:`next-${number}`,available:true,
    starts_at:day+'T11:00:00Z',ends_at:day+'T11:30:00Z',estimated_start:day+'T11:00:00Z',
    estimated_finish:day+'T11:30:00Z',upper_finish:day+'T11:30:00Z'};
  const booking={id:`booking-${number}`,token_number:number,slot:oldSlot,source:'self',
    status:'confirmed',deadline:null,risk:'none',version:1};
  const proposal={id:`proposal-${number}`,booking_id:booking.id,current:oldSlot,replacement,
    expires_at:session.expires_at,status:'pending'};
  return {booking,proposal};
}

for (const [width,zoom,focusTarget] of [[320,200,'consent'],[390,175,'accept'],[390,175,'outside'],[390,175,'removed'],[320,200,'back'],[390,175,'decline']]) {
  test(`a superseded proposal closes review and recovers ${focusTarget} focus at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.install({time:new Date('2030-01-07T10:00:00Z')});
    const day='2030-01-08',session={session_id:'proposal-refresh',user_id:'fixture-user',
      expires_at:'2030-01-09T00:00:00Z',can_use_operations:false,can_use_queue:false};
    const {booking,proposal}=fixture('Extended appointment and follow-up consultation',42,day,session);
    booking.deadline=day+'T11:15:00Z';
    proposal.replacement.branch_name='Central Business Park and East Consultation Centre';
    const writes=[],reads=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
      if(req.method()!=='GET'){
        writes.push(path);
        return route.fulfill({status:405,json:{}});
      }
      if(path==='/auth/web/session')return route.fulfill({json:session});
      if(path==='/schedule/bookings')return route.fulfill({json:[booking]});
      if(path===endpoint){
        reads.push(req.headers()['x-winterfell-session']);
        if(reads.length===2){
          await held;
          return route.fulfill({json:focusTarget==='removed'?[]:[{...proposal,status:'superseded'}]});
        }
        return route.fulfill({json:[proposal]});
      }
      if(path.startsWith('/appointment-waitlist'))return route.fulfill({json:{items:[]}});
      return route.fulfill({json:[]});
    });
    try{
      await page.goto('/book');

      const region=page.getByRole('region',{name:'Proposed appointment changes'});
      const review=region.getByRole('button',{name:'Review proposed time',exact:true});
      const refresh=region.getByRole('button',{name:'Refresh proposed changes',exact:true});
      const accept=region.getByRole('button',{name:'Accept new time',exact:true});
      const decline=region.getByRole('button',{name:'Decline and keep current appointment',exact:true});
      const risk=region.getByRole('checkbox',{name:/may finish after my deadline/});
      await expect(review).toBeVisible();
      await page.addStyleTag({content:`html{font-size:${zoom}% !important}`});
      await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.documentElement).fontSize)).toBe(16*zoom/100+'px');
      await review.press('Enter');
      await risk.press('Space');
      await expect(accept).toBeEnabled();
      if(focusTarget==='accept'){await page.keyboard.press('Tab');await page.keyboard.press('Tab');}
      const search=page.getByRole('textbox',{name:'Search businesses and categories'});
      if(focusTarget==='outside')await search.focus();
      const back=region.getByRole('button',{name:'Back without deciding',exact:true});
      const focused=focusTarget==='outside'?search:focusTarget==='accept'?accept:
        focusTarget==='back'?back:focusTarget==='decline'?decline:risk;
      if(focusTarget==='back'||focusTarget==='decline')await focused.focus();
      await expect(focused).toBeFocused();
      await page.clock.fastForward(20_000);
      await expect.poll(()=>reads.length).toBe(2);
      await expect(focused).toBeFocused();
      release();
      if(focusTarget==='removed')await expect(region.getByRole('status')).toHaveText('The proposed change is no longer available.');
      else {
        await expect(region.getByText('Booking changed',{exact:true})).toBeVisible();
        await expect(region.getByText(/^Current:/)).toBeVisible();
        await expect(region.getByText(/^Proposed:/)).toBeVisible();
      }
      await expect(focusTarget==='outside'?search:refresh).toBeFocused();
      await expect(review).toHaveCount(0);
      await expect(decline).toHaveCount(0);
      await expect(accept).toHaveCount(0);
      await expect(risk).toHaveCount(0);
      await expect(page.locator('#my-bookings').getByText('WF-0042',{exact:true})).toBeVisible();

      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(reads).toEqual(Array(2).fill(session.session_id));
      expect(writes).toEqual([]);
    }finally{release();}
  });
}
