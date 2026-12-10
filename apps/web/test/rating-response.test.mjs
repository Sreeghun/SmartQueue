import {test} from "node:test";
import assert from "node:assert/strict";
import {readVisitStars} from "../app/book/rating-response.ts";

test("completed-visit stars require the server contract",()=>{
  for(const stars of [null,1,2,3,4,5])assert.equal(readVisitStars({stars}),stars);
  for(const input of [null,[],{}, {stars:0},{stars:1.5},{stars:6},{stars:"5"},{stars:false},{stars:NaN}]){
    assert.equal(readVisitStars(input),undefined);
  }
});
