import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetParam, listedPrice, parseRupees } from "../../../packages/schedule-client/service-price.ts";

test("mobile and web convert exact rupees and distinguish a blank budget from zero",()=>{
  for (const [input, expected] of [["",null],[" 0 ",0],["400.25",40025],["4.5",450],["1000000",100000000]])
    assert.equal(parseRupees(input),expected);
  for (const invalid of ["1.001","-1","4e2","1000000.01","25,00","no"])
    assert.equal(parseRupees(invalid),undefined);
  assert.equal(budgetParam(null),"");
  assert.equal(budgetParam(0),"&max_price_minor=0");
  assert.equal(budgetParam(40025),"&max_price_minor=40025");
});

test("unknown or invalid price never renders as free",()=>{
  assert.equal(listedPrice(undefined),null);
  assert.equal(listedPrice(null),null);
  assert.equal(listedPrice(-5),null);
  assert.equal(listedPrice(1.5),null);
  assert.equal(listedPrice(0),"₹0.00");
  assert.equal(listedPrice(37550),"₹375.50");
});
