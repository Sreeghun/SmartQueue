import {test} from "node:test";
import assert from "node:assert/strict";
import {confirmedFavorite,readFavoriteList} from "../lib/saved-favorites-response.ts";

const row={id:"0cc50087-9bc1-4a40-aefd-1e3a117038bd",name:"Synthetic Studio",category:"salon"};
test("favorite list accepts only bounded valid rows, not malformed emptiness",()=>{
  assert.deepEqual(readFavoriteList([]),[]);
  assert.deepEqual(readFavoriteList([{...row,ignored:"private"}]),[row]);
  assert.deepEqual(readFavoriteList([{...row,category:"unavailable",name:"Private name"}]),[
    {...row,category:"unavailable",name:"Unavailable business"},
  ]);
  for(const payload of [null,{}, {items:[]},[null],[row,row],[{...row,id:"wrong"}],
    [{...row,name:{}}],Array(101).fill(row)])assert.throws(()=>readFavoriteList(payload));
});
test("favorite receipts must confirm the exact explicit saved value",()=>{
  assert.equal(confirmedFavorite({saved:false},false),true);
  assert.equal(confirmedFavorite({saved:true},true),true);
  for(const payload of [null,{saved:true},{saved:"false"},[]])assert.equal(confirmedFavorite(payload,false),false);
});
