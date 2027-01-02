// CHANNEL-MONEY-2JAN B: what the commission and expenses card sends. Bundle with esbuild, then `node --test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { costsBlocker, costsBody, costsCurrency, costsDraft, costsLink, feeHints, newFee, newRate, partialWords, rateHints } from './channelCosts';
import { matchRoute } from './v2/routes';

const ids = () => { let n = 1; return () => n++; };
const saved = {
  set: true, limits: { commission: 200, fees: 40 },
  costs: {
    charged_on: 'price_with_tax',
    commission: [
      { scope: 'all' as const, ref: null, percent: '12.5', from: '2026-12-01', label: 'Every product' },
      { scope: 'brand' as const, ref: 'b-1', percent: '9', from: '2026-12-01', label: 'Sample Brand' },
    ],
    fees: [
      { name: 'Handling', kind: 'per_order' as const, amount: { minor: 1550, currency: 'INR' }, percent: null, from: '2026-12-01' },
      { name: 'Payment', kind: 'percent_of_sale' as const, amount: null, percent: '2.25', from: '2026-12-01' },
    ],
  },
};

test('a saved answer goes back as it came, without the label', () => {
  const body = costsBody(costsDraft(saved, ids()));
  assert.deepEqual(body, {
    ...saved.costs, commission: saved.costs.commission.map(({ label: _label, ...r }) => r),
  });
});

test('a new dated rate keeps the earlier one, and the same day twice is stopped', () => {
  const next = ids();
  const d = costsDraft(saved, next);
  const row = { ...newRate(next(), '2027-01-02', d.commission[1]), percent: '10' };
  d.commission.push(row);
  assert.equal(costsBlocker(d), '');
  assert.equal(costsBody(d).commission.length, 3);
  assert.deepEqual(costsBody(d).commission[2], { scope: 'brand', ref: 'b-1', percent: '10', from: '2027-01-02' });
  assert.equal(rateHints({ ...row, from: '2026-12-01' }, d.commission).length, 1);
});

test('percents, amounts and names outside the rules are named', () => {
  const rate = newRate(1, '2027-01-02');
  for (const percent of ['', '-1', '100.01', '1.234', 'x']) assert.equal(rateHints({ ...rate, percent }, []).length, 1, percent);
  for (const percent of ['0', '100', '12.55']) assert.equal(rateHints({ ...rate, percent }, []).length, 0, percent);
  const fee = { ...newFee(1, '2027-01-02', 'INR'), name: 'Handling' };
  for (const amount of ['', '-5', '1.005']) assert.equal(feeHints({ ...fee, amount }, []).length, 1, amount);
  assert.equal(feeHints({ ...fee, amount: '0' }, []).length, 0);
  assert.equal(feeHints({ ...fee, amount: '0' }, [{ ...fee, id: 2, name: 'handling' }]).length, 1);
  assert.equal(feeHints({ ...fee, amount: '5', name: 'a'.repeat(61) }, []).length, 1);
});

test('a connection with nothing set starts with nothing chosen, whatever the server answers beside it', () => {
  const empty = { commission: [], fees: [] };
  for (const costs of [null, { charged_on: null, ...empty }, { charged_on: 'price_with_tax', ...empty }]) {
    const d = costsDraft({ set: false, costs }, ids());
    assert.deepEqual(d, { charged_on: '', ...empty });
    const withRate = { ...d, commission: [{ ...newRate(9, '2027-01-02'), percent: '5' }] };
    assert.equal(costsBlocker(withRate), 'Choose what a percentage is taken on.');
  }
});

test('a form with no rate and no fee is never saved', () => {
  const d = costsDraft(saved, ids());
  assert.ok(costsBlocker({ ...d, commission: [], fees: [] }));
  assert.equal(costsBlocker({ ...d, commission: [] }), '');
  assert.equal(costsBlocker({ ...d, fees: [] }), '');
});

test('a new amount fee is in the currency of the store, and waits for it', () => {
  const fee = { ...newFee(1, '2027-01-02', 'KWD'), name: 'Handling', amount: '1.255' };
  assert.equal(feeHints(fee, []).length, 0);
  assert.deepEqual(costsBody({ charged_on: 'price_with_tax', commission: [], fees: [fee] }).fees[0].amount, { minor: 1255, currency: 'KWD' });
  assert.equal(feeHints({ ...newFee(1, '2027-01-02', ''), name: 'Handling', amount: '5' }, []).length, 1);
});

test('the currency is the costs answer\'s own, and the settings\' only where it has none', () => {
  assert.equal(costsCurrency({ ...saved, currency: 'KWD' }, 'INR'), 'KWD');
  assert.equal(costsCurrency({ ...saved, currency: 'KWD' }, ''), 'KWD');
  for (const view of [saved, { ...saved, currency: null }, { ...saved, currency: '' }, null]) assert.equal(costsCurrency(view, 'USD'), 'USD');
  assert.equal(costsCurrency(saved, ''), '');
});

test('an estimate that leaves accounts out says so and links to the choice of account', () => {
  const whole = { commission: 10, fees: 5, total: 15 };
  const row = { channel: 'sample_market', connection_id: 'c-1' };
  for (const costs of [null, undefined, whole, { ...whole, partial: false }]) {
    assert.equal(partialWords(costs), '');
    assert.equal(costsLink({ ...row, costs }), '/channels?costs=c-1');
  }
  const costs = { ...whole, partial: true };
  assert.equal(partialWords(costs), 'Covers only the accounts with rates set');
  assert.equal(costsLink({ ...row, costs }), '/channels?costs=sample_market');
  assert.equal(costsLink({ channel: null, connection_id: null }), undefined);
});

test('the new calls have their own routes', () => {
  for (const m of ['GET', 'PUT', 'DELETE']) assert.equal(matchRoute(m, '/channels/connections/c-1/costs')?.route.from, '/channels/connections/:id/costs');
  const places = matchRoute('GET', '/analytics/panels/places')!.route;
  assert.equal(places.to, '/api/v2/insights/panels/places');
  assert.deepEqual(places.query!({ query: { from: '2026-12-01', to: '2026-12-31', level: 'city', channel: '', granularity: 'day' } } as any),
    { from: '2026-12-01', to: '2026-12-31', level: 'city' });
});
