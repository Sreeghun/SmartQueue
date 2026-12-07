import {test} from "node:test";
import assert from "node:assert/strict";
import {serviceFilterText, withServiceFilter} from "../lib/service-discovery.ts";

test("service discovery trims and encodes text as one literal query parameter",()=>{
  const url=new URL(withServiceFilter("/schedule/catalog?limit=100&one_per_business=true","  trim & style _%  "),"https://winterfell.test");
  assert.deepEqual([...url.searchParams],[["limit","100"],["one_per_business","true"],["service","trim & style _%"]]);
});

test("day availability keeps its business and date filters, and blank searches add nothing",()=>{
  const path="/schedule/catalog?tenant_id=my-business&day=2027-01-01&limit=100";
  assert.equal(withServiceFilter(path," "),path);
  const url=new URL(withServiceFilter(path,"Colour"),"https://winterfell.test");
  assert.deepEqual([...url.searchParams],[["tenant_id","my-business"],["day","2027-01-01"],["limit","100"],["service","Colour"]]);
  assert.equal(serviceFilterText("a".repeat(91)).length,80);
});

test("Unicode at the input boundary does not split characters or break encoding",()=>{
  const prefix="a".repeat(79);
  assert.equal(serviceFilterText(prefix+"\u{1F488}z"),prefix+"\u{1F488}");
  const route=new URL(withServiceFilter("/schedule/catalog",prefix+"\uD83D"),"https://winterfell.test");
  assert.equal(route.searchParams.get("service"),prefix+"\uFFFD");
});
