import {test} from "node:test";
import assert from "node:assert/strict";
import {currentDiscoverySearch,discoveryFinishClock, discoveryFinishParam, matchesDiscoveryFinish, localityFilterText, serviceFilterText, withDiscoveryFilters, withServiceFilter} from "../lib/service-discovery.ts";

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


test("locality and service send independent literal filters, and either can be cleared",()=>{
  const path="/schedule/catalog?limit=100&one_per_business=true";
  const base="https://winterfell.test";
  const both=new URL(withDiscoveryFilters(path,"  cut  "," North & City _% "),base);
  assert.deepEqual([...both.searchParams],[["limit","100"],["one_per_business","true"],
    ["service","cut"],["locality","North & City _%"]]);
  assert.equal(withDiscoveryFilters(path,"cut"," "),withServiceFilter(path,"cut"));
  const localityOnly=new URL(withDiscoveryFilters(path,"","North"),base);
  assert.equal(localityOnly.searchParams.get("service"),null);
  assert.equal(localityOnly.searchParams.get("locality"),"North");
  assert.equal(withDiscoveryFilters(path," "," "),path);
});

test("locality stays within the server bound without malformed URL encoding",()=>{
  const prefix="a".repeat(199);
  assert.equal(localityFilterText(prefix+"\u{1F488}z"),prefix+"\u{1F488}");
  assert.equal(localityFilterText("x".repeat(201)).length,200);
  assert.equal(localityFilterText("North\u0000 City"),"North City");
  const url=new URL(withDiscoveryFilters("/schedule/catalog","","\uD83D"),"https://winterfell.test");
  assert.equal(url.searchParams.get("locality"),"\uFFFD");
});

test("finish-by sends only a valid business-local clock with an applied visit date",()=>{
  assert.equal(discoveryFinishParam("2027-01-14"," 14:30 "),"&finish_by=14%3A30");
  assert.equal(discoveryFinishParam("2027-02-29","14:30"),"");
  assert.equal(discoveryFinishParam("2027-01-14","14:30&limit=99"),"");
  assert.match(discoveryFinishClock("","14:30").error,/Apply a visit date/);
  assert.match(discoveryFinishClock("2027-01-14","24:00").error,/24-hour time/);
});

test("finish-by result must be on the chosen local day and inside its conservative cutoff",()=>{
  const row={available:true,published:true,allocation:"appointment",timezone:"Asia/Kolkata",
    starts_at:"2027-01-14T07:00:00Z",estimated_finish:"2027-01-14T08:00:00Z",upper_finish:"2027-01-14T09:00:00Z"};
  assert.equal(matchesDiscoveryFinish(row,"2027-01-14","14:30"),true);
  assert.equal(matchesDiscoveryFinish(row,"2027-01-14","14:29"),false);
  assert.equal(matchesDiscoveryFinish(row,"2027-01-15","14:30"),false);
  assert.equal(matchesDiscoveryFinish({...row,upper_finish:undefined},"2027-01-14","14:30"),false);
  assert.equal(matchesDiscoveryFinish({...row,timezone:"Not/AZone"},"2027-01-14","14:30"),false);
  assert.equal(matchesDiscoveryFinish({...row,published:false},"2027-01-14","14:30"),false);
  assert.equal(matchesDiscoveryFinish({...row,timezone:"America/New_York",starts_at:"2027-11-07T04:00:00Z",
    estimated_finish:"2027-11-07T04:30:00Z",upper_finish:"2027-11-07T05:00:00Z"},"2027-11-07","01:30"),false);
});

test("a result or failure is current only for the exact filter URL and explicit retry revision",()=>{
  const snapshot={query:"/catalog?service=haircut&locality=Sample",sequence:4,rows:[],error:""};
  assert.equal(currentDiscoverySearch(snapshot,snapshot.query,4),snapshot);
  assert.equal(currentDiscoverySearch(snapshot,snapshot.query,5),null);
  assert.equal(currentDiscoverySearch(snapshot,"/catalog?service=haircut",4),null);
  assert.equal(currentDiscoverySearch(null,snapshot.query,4),null);
});
