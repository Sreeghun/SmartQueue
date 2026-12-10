import {expect,test} from '@playwright/test';

const id='38cf6bda-93f9-464c-bd27-3f9a6c97feb0';
const token='a'.repeat(64);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4GsAAAAASUVORK5CYII=','base64');
const session={session_id:'staff-fixture',user_id:'staff-user',expires_at:'2099-01-01T00:00:00Z',can_use_operations:true,can_use_queue:true};
const tenant={id:'fixture-tenant',name:'Sample Photo Studio',role:'owner',timezone:'UTC',status:'active'};
const photo={id,purpose:'gallery',content_type:'image/png',byte_count:png.length,status:'quarantined',created_at:'2026-12-08T10:00:00Z'};
async function fixtures(page, {unsafePreview=false}={}){
  const writes=[];
  let review='pending', revision=0, uploaded=false, withdrawn=false;
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname.replace('/api/v1','');
    if(path==='/auth/web/session')return route.fulfill({json:session});
    if(path==='/tenants')return route.fulfill({json:{items:[tenant]}});
    if(path==='/services')return route.fulfill({json:{items:[]}});
    if(path==='/schedule/professionals'||path==='/schedule/slots'||path==='/schedule/reception-bookings')return route.fulfill({json:[]});
    if(path.includes('/profile'))return route.fulfill({json:{...tenant,description:'Example studio',locality:'Sample district'}});
    if(path.startsWith('/business-media')){
      expect(req.headers()['x-winterfell-web']).toBe('1');
      expect(req.headers()['x-winterfell-session']).toBe(session.session_id);
      expect(req.headers()['x-tenant-id']).toBe(tenant.id);
    }
    if(path==='/business-media'){
      if(req.method()==='POST'){
        expect(req.headers()['content-type']).toBe('image/png');
        expect(req.postDataBuffer()).toEqual(png);
        expect(new URL(req.url()).searchParams.get('purpose')).toBe('gallery');
        writes.push('upload');uploaded=true;
        return route.fulfill({status:201,json:photo});
      }
      return route.fulfill({json:uploaded?[withdrawn?{...photo,status:"withdrawn"}:photo]:[]});
    }
    if(path.endsWith('/withdraw')){
      expect(req.method()).toBe('POST');
      expect(req.postDataJSON()).toEqual({confirmed:true});
      writes.push('withdraw');withdrawn=true;
      return route.fulfill({json:{...photo,status:'withdrawn'}});
    }
    if(path.endsWith('/preview')&&unsafePreview)return route.fulfill({body:png,headers:{'content-type':'text/html','cache-control':'no-store','x-media-preview-token':token}});
    if(path.endsWith('/preview'))return route.fulfill({body:png,headers:{'content-type':'image/png','cache-control':'no-store','access-control-expose-headers':'X-Media-Preview-Token','x-media-preview-token':token}});
    if(path.endsWith('/review')&&path.startsWith('/business-media')){
      if(req.method()==='POST'){
        const data=req.postDataJSON();
        expect(data.expected_revision).toBe(revision);
        if(data.decision==='approve')expect(data.preview_token).toBe(token);
        else expect(data).not.toHaveProperty('preview_token');
        writes.push(data.decision);
        revision++;
        review=data.decision==='approve'?'approved':'revoked';
      }
      return route.fulfill({json:{id,processing:'ready',review,revision,reviewed_at:revision===0?null:"2026-12-08T10:01:00Z"}});
    }
    return route.fulfill({status:404,json:{message:'Not part of fixture'}});
  });
  return writes;
}
test('private business photos require raw bounded intake, sanitized preview and explicit review decisions',async({page})=>{
  const writes=await fixtures(page);
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await expect(page.getByText('No private photos uploaded.')).toBeVisible();
  const file=page.getByLabel('Choose JPEG or PNG (up to 2 MiB)');
  const upload=page.getByRole('button',{name:'Upload to private quarantine'});
  await file.setInputFiles({name:'oversized.png',mimeType:'image/png',buffer:Buffer.alloc(2*1024*1024+1)});
  await expect(page.getByRole('alert').filter({hasText:'Choose an intact JPEG or PNG'})).toBeVisible();
  await expect(upload).toBeDisabled();
  await file.setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
  await upload.click();
  await expect(page.getByText('Photo quarantined. This upload does not publish it.')).toBeVisible();
  await page.getByRole('button',{name:'Review gallery photo 1'}).click();
  const panel=page.getByRole('region',{name:'Private scan and review'});
  await expect(panel.getByRole('button',{name:'Approve privately',exact:true})).toBeDisabled();
  await panel.getByRole('button',{name:'Open verified preview'}).click();
  await expect(panel.getByRole('img',{name:'Verified, sanitized business photo'})).toHaveAttribute('src',/^blob:/);
  await panel.getByRole('button',{name:'Approve privately',exact:true}).click();
  expect(writes).toEqual(['upload']);
  await panel.getByRole('button',{name:'Confirm: Approve privately'}).click();
  await expect(panel.getByRole('status')).toHaveText('Approved privately. This review does not publish the photo.');
  await expect(panel.getByRole('img')).toHaveCount(0);
  await panel.getByRole('button',{name:'Revoke approval',exact:true}).click();
  expect(writes).toEqual(['upload','approve']);
  await panel.getByRole('button',{name:'Confirm: Revoke approval'}).click();
  await expect(panel.getByRole('status')).toHaveText('Approval revoked. This review does not publish the photo.');
  await expect(panel.getByRole('button',{name:'Open verified preview'})).toHaveCount(0);
  expect(writes).toEqual(['upload','approve','revoke']);
});


test('private photo review fails closed when preview is not a sanitized PNG',async({page})=>{
  const writes=await fixtures(page,{unsafePreview:true});
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await page.getByLabel('Choose JPEG or PNG (up to 2 MiB)').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
  await page.getByRole('button',{name:'Upload to private quarantine'}).click();
  await page.getByRole('button',{name:'Review gallery photo 1'}).click();
  const panel=page.getByRole('region',{name:'Private scan and review'});
  await panel.getByRole('button',{name:'Open verified preview'}).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel.getByRole('img')).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Approve privately',exact:true})).toBeDisabled();
  expect(writes).toEqual(['upload']);
});


test('test-only photo withdrawal requires owner confirmation and clears review access',async({page})=>{
  test.skip(process.env.SMARTQUEUE_TEST_MEDIA_WITHDRAWAL_UI!=='1','Requires local development withdrawal controls.');
  const writes=await fixtures(page);
  await page.goto('/operations?tab=business-profile');
  await page.getByText('Private business photos',{exact:true}).click();
  await page.getByLabel('Choose JPEG or PNG (up to 2 MiB)').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
  await page.getByRole('button',{name:'Upload to private quarantine'}).click();
  const withdraw=page.getByRole('button',{name:'Withdraw gallery photo 1'});
  await expect(withdraw).toBeVisible();
  page.once('dialog',dialog=>dialog.dismiss());
  await withdraw.click();
  expect(writes).toEqual(['upload']);
  page.once('dialog',dialog=>dialog.accept());
  await withdraw.click();
  await expect(page.getByText('Photo withdrawn. It can no longer be previewed or served; the files stay private.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Review gallery photo 1'})).toBeDisabled();
  await expect(withdraw).toHaveCount(0);
  expect(writes).toEqual(['upload','withdraw']);
  if(process.env.SMARTQUEUE_MEDIA_WITHDRAWAL_SCREENSHOT){
    await page.locator('details').filter({has:page.getByText('Private business photos',{exact:true})}).last()
      .screenshot({path:process.env.SMARTQUEUE_MEDIA_WITHDRAWAL_SCREENSHOT});
  }
});
