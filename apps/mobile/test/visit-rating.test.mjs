import {test} from "node:test";
import assert from "node:assert/strict";
import {readVisitStars} from "../lib/visit-rating.ts";

test("mobile visit rating decodes only null or integer 1-5",()=>{
  for(const stars of [null,1,2,3,4,5])assert.equal(readVisitStars({stars}),stars);
  for(const payload of [undefined,null,[],{}, {stars:0},{stars:4.5},{stars:6},{stars:"3"},{stars:false}]){
    assert.equal(readVisitStars(payload),undefined);
  }
});
