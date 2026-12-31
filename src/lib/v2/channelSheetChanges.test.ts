// CHANNEL-STEPS-31DEC: a dry run keeps the server's `changes`. Bundle with esbuild, then `node --test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHANNEL_ROUTES } from './areas/channels';
import { changeTotal, otherChanges, sheetChanges } from '../marketFiles';
import { groupRuns } from '../channelDesk';

const apply = CHANNEL_ROUTES.find((r) => r.from === '/channels/:id/import/apply' && r.m === 'POST')!.reply as (d: unknown) => any;

test('briefPlan passes the sheet changes of a dry run through, null when there are none', () => {
  const changes = { cancelled: 1, returned: 0, delivered: 1, unchanged: 0, not_held: 0, problems: 1, unknown_words: ['Lost'],
    items: [
      { row: 2, order_ref: 'A1', order_number: 'O-1', said: 'delivered', from: 'shipped', to: 'delivered', action: 'deliver', outcome: 'planned' },
      { row: 3, order_ref: 'A2', order_number: 'O-2', said: 'cancelled', from: 'pending', to: 'cancelled', action: 'cancel', outcome: 'planned' },
      { row: 4, order_ref: 'A3', order_number: 'O-3', said: 'unknown', from: 'pending', to: null, action: null, outcome: 'problem', code: 'unknown_word', message: 'Check.' },
    ] };
  const plan = apply({ kind: 'order_plan', order_plan: { orders: [], changes } });
  assert.deepEqual(plan.changes, changes);
  assert.equal(apply({ kind: 'order_plan', order_plan: { orders: [] } }).changes, null);
  assert.equal(changeTotal(plan.changes), 2);
  assert.deepEqual(sheetChanges(plan.changes)!.items.map((i) => i.orderRef), ['A3', 'A2', 'A1']);
  assert.equal(sheetChanges(null), null);
});

test('a return line is counted once beside the order changes', () => {
  const changes = { cancelled: 1, returned: 2, delivered: 1 };
  assert.equal(otherChanges(changes, 2), 2);
  assert.equal(otherChanges(changes, 0), 4);
  assert.equal(otherChanges(null, 2), 0);
});

test('one heading per run of equal group, and a field with no group is kept', () => {
  const runs = groupRuns([
    { key: 'a', group: 'stock_file', group_label: 'Stock file' }, { key: 'b', group: 'stock_file', group_label: 'Stock file' },
    { key: 'c', group: 'order_sheet', group_label: 'Order sheet' }, { key: 'd' },
  ]);
  assert.deepEqual(runs.map((r) => [r.label, r.fields.map((f) => f.key)]), [['Stock file', ['a', 'b']], ['Order sheet', ['c']], ['', ['d']]]);
});
