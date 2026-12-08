import {test,expect} from '@playwright/test';

test('kiosk language switching preserves the existing private digital ticket',async({page})=>{
  const kioskKey='k'.repeat(43);
  const qrRef='t'.repeat(43);
  let requests=0;
  await page.route('**/api/v1/kiosk**',async route=>{
    const r=route.request();
    const path=new URL(r.url()).pathname;
    if(r.method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,idempotency-key,content-type','access-control-allow-methods':'GET,POST,OPTIONS'}});
    expect(r.headers().authorization).toBe('Kiosk '+kioskKey);
    expect(r.headers().cookie).toBeUndefined();
    const headers={'access-control-allow-origin':'*'};
    if(path.endsWith('/check-in')){
      requests++;
      expect(r.headers()['idempotency-key']).toBeTruthy();
      return route.fulfill({status:201,headers,json:{token_number:51,business_date:'2026-12-08',reference:qrRef}});
    }
    return route.fulfill({headers,json:{accepting_walk_ins:true}});
  });
  await page.goto('/kiosk#'+kioskKey);
  await expect(page.getByRole('button',{name:'Get a walk-in ticket'})).toBeEnabled();
  await page.getByRole('button',{name:'తెలుగు',exact:true}).click();
  await expect(page.getByRole('main')).toHaveAttribute('lang','te');
  await expect(page.getByRole('button',{name:'తెలుగు',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'వాక్-ఇన్ టికెట్ పొందండి'}).click();
  await expect(page.getByText('WF-0051',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'हिन्दी',exact:true}).click();
  await expect(page.getByRole('main')).toHaveAttribute('lang','hi');
  await expect(page.getByText('WF-0051',{exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'टिकट की स्थिति खोलें'})).toHaveAttribute('href',new RegExp('/ticket-status#'+qrRef+'$'));
  expect(requests).toBe(1);
  if(process.env.WINTERFELL_KIOSK_SCREENSHOT) await page.getByRole('main').screenshot({path:process.env.WINTERFELL_KIOSK_SCREENSHOT,animations:'disabled'});
});
