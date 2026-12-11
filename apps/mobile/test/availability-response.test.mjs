import {test} from "node:test";
import assert from "node:assert/strict";
import {InvalidAvailability,InvalidBudgetAvailability,readMobileCatalog,readSavedBusiness} from "../lib/availability-response.ts";

const starts="2026-12-10T19:00:00Z",ends="2026-12-10T19:45:00Z";
const slot={id:"fixture-slot",tenant_id:"fixture-business",business:"Sample studio",category:"salon",professional:"Sample stylist",
  service:"Trim",specialty:"",timezone:"Asia/Kolkata",available:true,published:true,allocation:"appointment",
  starts_at:starts,ends_at:ends,estimated_start:starts,estimated_finish:ends,upper_finish:ends,
  duration_min:45,buffer_min:0};
const scope={business:slot.tenant_id,day:"2026-12-11"};

test("only a successful array can be an empty catalog; malformed rows are all-or-nothing",()=>{
  assert.deepEqual(readMobileCatalog([]),[]);
  for(const value of [null,{},[null],[slot,{...slot,category:{name:"Bad"}}],[slot,slot],
    [{...slot,timezone:"Invalid/Zone"}],[{...slot,starts_at:"Some day"}],
    [{...slot,published:false}],[{...slot,allocation:"walk_in"}]]){
    assert.throws(()=>readMobileCatalog(value),InvalidAvailability);
  }
});

test("availability cannot escape its business or its business-local date",()=>{
  assert.deepEqual(readMobileCatalog([slot],scope),[slot]);
  assert.throws(()=>readMobileCatalog([slot,{...slot,id:"foreign",tenant_id:"other"}],scope),InvalidAvailability);
  assert.throws(()=>readMobileCatalog([slot],{...scope,day:"2026-12-10"}),InvalidAvailability);
});

test("opening a saved business validates only public identity and its limited catalog",()=>{
  const {tenant_id:business,name="Sample studio",category,timezone}=slot;
  assert.deepEqual(readSavedBusiness({id:business,name,category,timezone,private:"ignored"},business),{id:business,name,category,timezone});
  assert.throws(()=>readSavedBusiness({id:"different",name,category,timezone},business),InvalidAvailability);
  assert.throws(()=>readSavedBusiness({id:business,name,category,timezone:"bad"},business),InvalidAvailability);
  assert.throws(()=>readMobileCatalog([slot,{...slot,id:"second"}],{business,limit:1}),InvalidAvailability);
});

test("zero is a listed rupee price, but missing or above-budget prices cannot satisfy budgeted availability",()=>{
  const zero={...slot,price_currency:"INR",price_minor:0};
  assert.deepEqual(readMobileCatalog([zero],{budget:0}),[zero]);
  assert.deepEqual(readMobileCatalog([slot],{...scope,budget:null}),[slot]);
  for(const invalid of [slot,{...zero,price_currency:null},{...zero,price_minor:1}]){
    assert.throws(()=>readMobileCatalog([zero,{...invalid,id:"other"}],{...scope,budget:0}),InvalidBudgetAvailability);
  }
});
