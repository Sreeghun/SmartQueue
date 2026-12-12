import {expect,test} from '@playwright/test';

for(const [width,text] of [[320,200],[390,175]]) {
  test(`week tiles expose the selected date's actual load state at ${width}px`, async ({page}) => {
    await page.setViewportSize({width,height:840});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00Z'));
    const tenant={id:'calendar-description-fixture',name:'Sample Studio',role:'receptionist',timezone:'Asia/Kolkata',status:'active'};
    const session={session_id:'calendar-description-fixture',user_id:'calendar-staff',expires_at:'2099-01-01T00:00:00Z',
      can_use_operations:true,can_use_queue:true};
    const reads=[],writes=[];
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/v1/**',async route=>{
      const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
      if(req.method()!=='GET') writes.push(path);
      if(path==='/auth/web/session') return route.fulfill({json:session});
      if(path==='/tenants') return route.fulfill({json:{items:[tenant]}});
      if(path==='/services') return route.fulfill({json:{items:[]}});
      if(path==='/schedule/slots'){
        expect(req.headers()['x-tenant-id']).toBe(tenant.id);
        const day=url.searchParams.get('day');
        reads.push(day);
        if(day==='2030-01-08'){
          await held;
          return route.fulfill({status:503,json:{message:'Fixture outage'}});
        }
        return route.fulfill({json:[{
          id:'walk-in-monday',professional:'LongProfessionalDisplayName'.repeat(3),service:'Synthetic capacity review',
          branch_name:'ExtendedBranchDisplayName'.repeat(3),starts_at:'2030-01-07T13:00:00Z',
          allocation:'walk_in',available:true,published:false,duration_min:30,buffer_min:5,
        }]});
      }
      return route.fulfill({json:[]});
    });

    await page.goto('/operations?tab=calendar');
    await page.addStyleTag({content:`html{font-size:${text}%!important}`});
    const calendar=page.getByRole('region',{name:'Appointment calendar'});
    const group=calendar.getByRole('group',{name:'Choose business date'});
    const days=group.getByRole('button');
    const monday=group.getByRole('button',{name:/Monday.*7 January/});
    const tuesday=group.getByRole('button',{name:/Tuesday.*8 January/});
    await expect(monday).toHaveAccessibleDescription('1 loaded');
    await expect(tuesday).toHaveAccessibleDescription('Not loaded');
    await calendar.getByLabel('Capacity').selectOption('appointment');
    await expect(calendar.getByText('No matches for this capacity filter on this page.')).toBeVisible();
    await expect(monday).toHaveAccessibleDescription('1 loaded');

    await tuesday.focus();
    await page.keyboard.press('Enter');
    await expect(tuesday).toHaveAccessibleDescription('Loading');
    await expect(monday).toHaveAccessibleDescription('Not loaded');
    await expect(tuesday).toBeFocused();
    release();
    await expect(tuesday).toHaveAccessibleDescription('Unavailable');
    await expect(tuesday).toBeFocused();
    await expect(calendar.getByText('No matches for this capacity filter on this page.')).toHaveCount(0);

    expect(await days.evaluateAll(nodes=>{
      const boxes=nodes.map(node=>node.getBoundingClientRect());
      return boxes.every((box,i)=>box.width>=44&&box.height>=44&&box.left>=0&&box.right<=innerWidth
        &&boxes.slice(i+1).every(other=>box.right<=other.left||other.right<=box.left||box.bottom<=other.top||other.bottom<=box.top));
    })).toBe(true);
    expect(await calendar.evaluate(node=>node.scrollWidth<=node.clientWidth+1
      &&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const dayGrid=calendar.getByRole('button',{name:'Day grid'});
    await dayGrid.focus();
    await page.keyboard.press('Enter');
    await expect(dayGrid).toBeFocused();
    await expect(group).toHaveCount(0);
    await expect(calendar.getByRole('alert')).toHaveText('Couldn’t load this date’s intervals.');
    await expect(calendar.getByLabel('Capacity')).toHaveValue('appointment');
    expect(reads).toEqual(['2030-01-07','2030-01-08']);
    expect(writes).toEqual([]);
  });
}
