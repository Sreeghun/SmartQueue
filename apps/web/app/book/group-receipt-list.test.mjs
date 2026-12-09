import assert from 'node:assert/strict';
import {test} from 'node:test';
import {isGroupReceiptList} from '../../../../packages/schedule-client/group-receipt-list.ts';

const time='2026-12-10T03:30:00Z';
const booking={id:'visit',status:'confirmed',version:1,token_number:1,
  slot:{business:'Example Studio',service:'Consultation',professional:'Example staff',starts_at:time,timezone:'Asia/Kolkata'}};
const receipt={id:'group',estimated_finish:time,upper_finish:time,deadline:null,risk:'none',items:[booking]};

test('group receipts accept a bounded list or an empty history and reject broken shapes',()=>{
  assert.equal(isGroupReceiptList([]),true);
  assert.equal(isGroupReceiptList([receipt]),true);
  assert.equal(isGroupReceiptList({items:[]}),false);
  assert.equal(isGroupReceiptList([{...receipt,items:{}}]),false);
  assert.equal(isGroupReceiptList([{...receipt,items:[null]}]),false);
  assert.equal(isGroupReceiptList([{...receipt,items:[{...booking,slot:{...booking.slot,timezone:'invalid'}}]}]),false);
  assert.equal(isGroupReceiptList(Array.from({length:26},()=>receipt)),false);
});
