import {expect,test} from "@playwright/test";

for(const width of [320,390,768,1280]){
  test("reception scan, manual fallback and long appointment review fit at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:740});
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.addInitScript(()=>{
      window.rejectCamera=false;
      Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:()=>{
        if(!window.rejectCamera)return new Promise(()=>{});
        return Promise.reject(new DOMException("Synthetic denial","NotAllowedError"));
      }}});
    });
    const code="Appointment "+"w".repeat(43);
    const service="DermatologyAndAdvancedRehabilitationConsultation";
    const token=2147483647;
    const reads=[],writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,can_use_queue:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[
        {id:"synthetic-studio",name:"Synthetic studio",role:"receptionist",timezone:"Asia/Kolkata",status:"active"},
      ]}});
      if(path==="/services")return route.fulfill({json:{items:[]}});
      if(path==="/schedule/appointment-check-in/preview"){
        reads.push(req.postDataJSON());
        return route.fulfill({json:{service,token_number:token,starts_at:"2099-12-31T08:00:00Z",timezone:"Asia/Kolkata"}});
      }
      if(req.method()!=="GET"){
        writes.push(req.postDataJSON());
        return route.fulfill({json:{token_number:token,status:"checked_in"}});
      }
      return route.fulfill({json:[]});
    });
    await page.goto("/operations?tab=reception");
    const panel=page.getByRole("region",{name:"Appointment QR at reception"});
    const open=panel.getByRole("button",{name:"Open camera"});
    const close=panel.getByRole("button",{name:"Close camera"});
    const input=panel.getByRole("textbox",{name:"Scan or paste the appointment code"});
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(close).toBeFocused();
    await page.addStyleTag({content:"html{font-size:150%!important}"});
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await page.evaluate(()=>{window.rejectCamera=true;});
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await input.fill(code);
    await input.press("Enter");
    const heading=panel.getByRole("heading",{name:service});
    await expect(heading).toBeFocused();
    expect(reads).toEqual([{code}]);
    expect(writes).toEqual([]);
    const geometry=await heading.evaluate(node=>{
      const token=node.parentElement.nextElementSibling.getBoundingClientRect();
      const card=node.parentElement.parentElement.getBoundingClientRect();
      const heading=node.getBoundingClientRect();
      const text=document.createRange();
      text.selectNodeContents(node);
      const lines=Array.from(text.getClientRects());
      const style=getComputedStyle(node),canvas=document.createElement("canvas");
      const context=canvas.getContext("2d");context.font=style.font;
      return {hasLabelRoom:heading.width>=context.measureText("Consult").width,
        breaksOutside:lines.some(line=>line.right>card.right+1||line.left<card.left-1
          ||line.right>token.left+1&&line.left<token.right-1&&line.top<token.bottom&&line.bottom>token.top),
        tokenOutside:token.right>card.right+1||token.left<card.left-1};
    });
    expect(geometry).toEqual({hasLabelRoom:true,breaksOutside:false,tokenOutside:false});
    expect(await panel.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    const start=panel.getByRole("button",{name:"Start appointment"});
    const checkIn=panel.getByRole("button",{name:"Check in only"});
    await start.focus();
    await expect(start).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(checkIn).toBeFocused();
    await checkIn.evaluate(node=>node.closest("section").querySelector("h4").scrollIntoView({block:"center"}));
    await page.screenshot({path:info.outputPath("reception-review-"+width+".png"),animations:"disabled"});
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("status").filter({hasText:"checked in."})).toBeFocused();
    expect(writes).toEqual([{code}]);
  });
}
