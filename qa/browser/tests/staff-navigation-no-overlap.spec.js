import {expect,test} from "@playwright/test";

for(const width of [320,390,768,1280]) {
  test("Operations navigation labels fit and remain keyboard reachable at "+width,async({page},info)=>{
    await page.setViewportSize({width,height:720});
    await page.emulateMedia({reducedMotion:"reduce"});
    const writes=[];
    await page.route("**/api/v1/**",async route=>{
      const req=route.request(),path=new URL(req.url()).pathname.replace("/api/v1","");
      if(req.method()!=="GET")writes.push(path);
      if(path==="/auth/web/session")return route.fulfill({json:{
        session_id:"synthetic-session",expires_at:"2099-01-01T00:00:00Z",can_use_operations:true,can_use_queue:true,
      }});
      if(path==="/tenants")return route.fulfill({json:{items:[
        {id:"synthetic-studio",name:"Synthetic studio",role:"owner",timezone:"UTC",status:"active"},
      ]}});
      if(path==="/businesses/synthetic-studio/profile")return route.fulfill({json:{description:"Sample studio",locality:"Test locality"}});
      if(path==="/business-verification/request")return route.fulfill({json:{status:"not_requested",submitted_at:null}});
      if(["/services","/branches","/resources"].includes(path))return route.fulfill({json:{items:[],next_cursor:null}});
      return route.fulfill({json:[]});
    });
    await page.goto("/operations");
    await expect(page.getByLabel("Active business")).toHaveValue("synthetic-studio");
    // Enlarge the root font, preserving the actual grid and viewport.
    await page.addStyleTag({content:"html { font-size: 150% !important; }"});
    const nav=page.getByRole("navigation",{name:"Operations sections"});
    const more=nav.getByRole("button",{name:"More tools"});
    if(width<=900) {
      await more.focus();
      await page.keyboard.press("Enter");
      await expect(more).toHaveAttribute("aria-expanded","true");
    }
    const geometry=await nav.locator("a").evaluateAll(links=>links.filter(link=>link.offsetWidth>0).map(link=>{
      const row=link.getBoundingClientRect();
      const svg=link.querySelector("svg").getBoundingClientRect();
      const range=document.createRange();
      range.selectNodeContents(link.querySelector("span"));
      const lines=Array.from(range.getClientRects()).filter(line=>line.width>0);
      return {
        label:link.textContent.trim(),
        labelOutside:lines.some(line=>line.left<row.left-1||line.right>row.right+1||line.top<row.top-1||line.bottom>row.bottom+1),
        iconOverlap:lines.some(line=>line.left<svg.right-1&&line.right>svg.left+1&&line.top<svg.bottom-1&&line.bottom>svg.top+1),
      };
    }));
    expect(geometry.length).toBeGreaterThan(10);
    expect(geometry.filter(row=>row.labelOutside||row.iconOverlap)).toEqual([]);
    const active=nav.getByRole("link",{name:"Reservations",exact:true});
    await active.focus();
    await page.keyboard.press("Enter");
    await expect(active).toHaveAttribute("aria-current","page");
    await expect(page.locator("#operations-active-panel")).toBeFocused();
    const collapse=page.getByRole("button",{name:"Collapse sidebar"});
    await collapse.focus();
    await page.keyboard.press("Enter");
    if(width<=900) await expect(nav).toBeHidden();
    else await expect(active).toBeVisible();
    await expect(page.getByRole("button",{name:"Expand sidebar"})).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(active).toBeVisible();
    await expect(page.getByRole("button",{name:"Collapse sidebar"})).toBeFocused();
    expect(writes).toEqual([]);
    await nav.screenshot({path:info.outputPath("operations-nav-"+width+".png"),animations:"disabled"});
  });
}
