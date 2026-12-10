import {test} from "node:test";
import assert from "node:assert/strict";
import {orderDiscovery} from "../app/book/discovery-order.ts";

const row=(id,price,start,currency="INR")=>({id,tenant_id:id,starts_at:`2026-12-12T${start}:00Z`,price_minor:price,price_currency:currency});

test("price sort keeps current representative, honors zero and sends unavailable prices last",()=>{
  const laterCheap=row("alternate",10,"14:00");
  const groups=[[row("high",60000,"10:00"),laterCheap],[row("none",null,"10:30")],
    [row("low",45000,"11:00")],[row("mismatch",1,"11:30",null)],[row("unsupported",2,"12:30","USD")],
    [row("zero",0,"13:00")]];
  assert.deepEqual(orderDiscovery(groups,"soonest"),groups);
  const result=orderDiscovery(groups,"price");
  assert.deepEqual(result.map(group=>group[0].id),["zero","low","high","none","mismatch","unsupported"]);
  assert.equal(result[2][1],laterCheap);
  assert.equal(groups[0][0].id,"high");
});

test("equal prices use appointment start and stable identifiers",()=>{
  const groups=[[row("b",700,"11:00")],[row("a",700,"12:00")],[row("c",700,"10:00")],[row("a1",700,"11:00")]];
  assert.deepEqual(orderDiscovery(groups,"price").map(group=>group[0].id),["c","a1","b","a"]);
});

test("soonest corrects out-of-order groups without changing their representative",()=>{
  const first=row("first",null,"10:00"),later=row("later",0,"13:00"),ties=row("alpha",1200,"10:00");
  const groups=[[later],[first,row("second-service",0,"11:00")],[ties]];
  assert.deepEqual(orderDiscovery(groups,"soonest").map(group=>group[0].id),["alpha","first","later"]);
  assert.equal(groups[0][0],later);
});
