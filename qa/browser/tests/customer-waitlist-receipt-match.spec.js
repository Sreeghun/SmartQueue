import {expect,test} from "@playwright/test";

for(const [width,zoom,action] of [[320,200,"join"],[390,175,"leave"]]){
  test(`waitlist ${action} needs a matching receipt at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({reducedMotion:"reduce"});
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const option={business:"Synthetic Studio",service:"Consultation",service_id:"sample-service",timezone:"Asia/Kolkata"};
    const entry={...option,id:"sample-entry",day,status:"waiting",version:1};
    let saved=action==="leave"?entry:null,reads=0;
    const writes=[];
    await page.route("**/api/v1/**",route=>{
      const req=route.request(),path=new URL(req.url()).pathname.slice(7);
      if(path==="/auth/web/session")return route.fulfill({json:{session_id:"fixture-session",user_id:"customer",expires_at:"2099-01-01T00:00:00Z",can_use_operations:false,can_use_queue:false}});
      if(path==="/appointment-waitlist/options")return route.fulfill({json:{items:[option]}});
      if(req.method()!=="GET"){
        writes.push([req.method(),path,req.postDataJSON(),req.headers()["x-winterfell-session"]]);
        saved=action==="join"?entry:{...entry,status:"cancelled",version:2};
        return route.fulfill({status:action==="join"?201:200,json:action==="join"
          ? {...saved,service_id:"another-service"}
          : {...saved,id:"another-entry"}});
      }
      if(path==="/appointment-waitlist"){
        expect(req.headers()["x-winterfell-session"]).toBe("fixture-session");
        reads++;
        return route.fulfill({json:{items:saved?[saved]:[]}});
      }
      return route.fulfill({json:path==="/appointment-waitlist/offers"?{items:[]}:[]});
    });
    await page.goto("/book");
    await page.addStyleTag({content:`html{font-size:${zoom}% !important;}`});
    const panel=page.getByRole("region",{name:"Appointment waitlist",exact:true});
    const heading=panel.getByRole("heading",{name:"Appointment waitlist",exact:true});
    if(action==="join"){
      await panel.getByLabel("Waitlist service").selectOption(option.service_id);
      await panel.getByLabel("Preferred date").fill(day);
      await panel.getByRole("button",{name:"Join waitlist"}).press("Enter");
    }else{
      await panel.getByRole("button",{name:/Cancel waitlist entry for/}).press("Enter");
      expect(writes).toEqual([]);
      await panel.getByRole("button",{name:"Confirm leaving waitlist"}).press("Enter");
    }
    await expect(panel.getByRole("alert")).toContainText("change wasn’t confirmed");
    await expect(panel.getByText(/You joined the appointment waitlist|Waitlist entry cancelled\./)).toHaveCount(0);
    await expect(heading).toBeFocused();
    const check=panel.getByRole("button",{name:"Check waitlist entries"});
    expect(reads).toBe(1);
    await page.keyboard.press("Tab");
    await expect(check).toBeFocused();
    await page.keyboard.press("Enter");
    if(action==="join"){
      await expect(panel.getByText("You already joined for this service and date.")).toBeVisible();
      await expect(panel.getByLabel("Preferred date")).toHaveValue(day);
      await expect(panel.getByRole("button",{name:"Join waitlist"})).toBeDisabled();
    }else{
      await expect(panel.getByText(/· Cancelled$/)).toBeVisible();
      await expect(panel.getByRole("button",{name:/Cancel waitlist entry for/})).toHaveCount(0);
    }
    expect(reads).toBe(2);
    expect(writes).toEqual([action==="join"
      ? ["POST","/appointment-waitlist",{service_id:option.service_id,day},"fixture-session"]
      : ["PATCH","/appointment-waitlist/sample-entry/cancel",{expected_version:1},"fixture-session"]]);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  });
}
