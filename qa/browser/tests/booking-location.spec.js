import { expect, test } from '@playwright/test';

test('a location change discards the previous appointment selection', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({width: 390, height: 844});
  const day = new Date().toISOString().slice(0, 10);
  const start = day + 'T10:00:00Z';
  const end = day + 'T10:30:00Z';
  const fixture = {tenant_id:'local-fixture',business:'Location fixture',category:'salon',timezone:'UTC',professional:'Test stylist',specialty:'Hair',service:'Test service',
    starts_at:start,ends_at:end,duration_min:30,buffer_min:0,allocation:'appointment',available:true,published:true,estimated_start:start,estimated_finish:end,upper_finish:end};
  const north = {...fixture,id:'north-slot',branch_name:'North Branch'};
  const south = {...fixture,id:'south-slot',branch_name:'South Branch'};
  const legacy = {...fixture,id:'unassigned-slot'};
  await page.route('**/api/v1/schedule/catalog?*', route => route.fulfill({
    json: new URL(route.request().url()).searchParams.has('day') ? [north, south, legacy] : [north],
  }));
  await page.goto('/book');
  await page.getByRole('button',{name:'Explore availability'}).click();
  const dialog=page.getByRole('dialog',{name:'Book your visit'});
  const locations=dialog.getByRole('group',{name:'Appointment location'});
  const northTime=dialog.getByRole('button',{name:/Test stylist.*Test service.*North Branch/});
  const southTime=dialog.getByRole('button',{name:/Test stylist.*Test service.*South Branch/});
  const review=dialog.getByRole('complementary',{name:'Appointment summary'});
  await northTime.click();
  await expect(review.getByText('North Branch',{exact:true})).toBeVisible();
  await locations.getByRole('button',{name:'South Branch',exact:true}).click();
  await expect(northTime).toHaveCount(0);
  await expect(southTime).toBeVisible();
  await expect(review.getByText('Your visit, at a glance')).toBeVisible();
  await southTime.click();
  await expect(review.getByText('South Branch',{exact:true})).toBeVisible();
  await locations.getByRole('button',{name:'No branch listed',exact:true}).click();
  await expect(southTime).toHaveCount(0);
  await expect(review.getByText('Your visit, at a glance')).toBeVisible();
  await locations.getByRole('button',{name:'All locations',exact:true}).click();
  await expect(northTime).toBeVisible();
  await expect(southTime).toBeVisible();
});
