import { strict as assert } from 'node:assert';
import { nextStep, posted } from '../src/components/returns/rtoReceipt.ts';
import { test } from 'node:test';

const receipt = { status:'received', total_good:1, total_damaged:0, mismatch_count:0, item_count:1, refund_due:false };
test('matched COD receipt completes the warehouse step only', () => {
  assert.equal(nextStep(receipt), 'Warehouse complete');
  assert.equal(nextStep({...receipt, mismatch_count:null}), 'Verify counts');
  assert.equal(nextStep({...receipt, total_good:0}), 'Verify counts');
});
test('pending and cancelled receipts cannot show a completed warehouse step', () => {
  for (const status of ['pending','cancelled']) {
    assert.equal(posted({status}), false);
    assert.doesNotMatch(nextStep({...receipt,status}), /complete/);
  }
});
test('short and excess lines cannot cancel each other out', () => {
  const items = [{qty_expected:2,qty_received:1},{qty_expected:1,qty_received:2}];
  assert.match(nextStep({...receipt, items}), /quantity difference/);
});
test('damage and refund follow-ups are independent', () => {
  assert.equal(nextStep({...receipt, total_damaged:1, refund_due:true}), 'Check held stock · Check refund status');
  assert.equal(nextStep({...receipt, refund_due:true}), 'Check refund status');
  assert.equal(posted({status:'reconciled'}), true);
});
