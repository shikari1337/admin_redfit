/** Offline test entry, bundled in the same way as ndrQueue.test.ts. */
import { deliveryRequestOf, deliverySupportOf, syncResults, SYNC_PAGE_SIZE } from './deliverySupport';
import { wholeMonthOf, rangeForMonth, validMonth } from '../components/shipments/ShipmentMonth';

let checks = 0;
function equal(actual: unknown, expected: unknown, name: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(name);
  checks++;
}
function rejects(fn: () => unknown, name: string) {
  try { fn(); } catch { checks++; return; }
  throw new Error(name);
}

const cases = [
  { id: 'c1', attempt: 1, status: 'answered', channel: 'email', updated_at: '2024-03-10T10:00:00Z',
    courier_ref: 'CASE-31', update: 'Under review.', raw: 'hidden', email: 'owner@example.invalid' },
  { id: 'c2', attempt: 2, status: 'new value', channel: 'raw', courier_ref: 'test@example.invalid',
    raised_at: 'invalid', update: 'Contact test@example.invalid' },
];
equal(deliveryRequestOf({ providerData: { ndrHelpRequest: { action: 'self_pickup', at: '2024-03-11T11:01:00Z' } } })?.title, 'Asked to collect the parcel in person', 'help request');
equal(deliveryRequestOf({ provider_data: { ndr_help_request: { action: 'reattempt', at: '2024-03-11T11:01:00Z' } } }), null, 'retry is separate from help');
const desk = deliverySupportOf({ enabled: true, whatsapp_updates: false, self_pickup: true, customer_action: 'self_pickup', cases });
equal(desk.action, 'Asked to collect the parcel in person', 'pickup is a request');
equal(desk.cases.map(c => c.id), ['c2', 'c1'], 'latest attempt first');
equal(desk.whatsapp, false, 'disabled stays off');
equal(desk.cases[1].email, true, 'email route');
equal(desk.cases[1].courierRef, 'CASE-31', 'public reference');
equal(desk.cases[0].status, 'unknown', 'unsupported status');
equal(desk.cases[0].raisedAt, null, 'invalid time');
equal(JSON.stringify(desk).includes('@'), false, 'mail omitted');
equal(JSON.stringify(desk).includes('hidden'), false, 'raw content omitted');
equal(deliverySupportOf({ cases: [], customer_action: '__proto__' }).action, null, 'unknown action');
equal(deliverySupportOf({ cases: [], customer_action: 'courier_contact' }).action, 'Asked for help contacting the courier', 'contact action');
rejects(() => deliverySupportOf({}), 'not the same as no tickets');
rejects(() => deliverySupportOf({ cases: [{ id: 'unknown', attempt: 0 }] }), 'invalid attempt');
const ids = ['a', 'b', 'c', 'd'];
const items = ids.map((id, index) => ({ id, outcome: ['updated', 'failed', 'skipped', 'unchanged'][index] }));
equal([...syncResults({ items }, ids).values()], ['updated', 'failed', 'skipped', 'unchanged'], 'partial success');
equal(syncResults(items, ids).size, 4, 'normalised response');
rejects(() => syncResults({ items: [] }, ids), 'missing rows');
rejects(() => syncResults({ items }, ['b', 'c', 'd', 'e']), 'wrong shipment');
rejects(() => syncResults([...items, items[0]], ids), 'duplicate result');
rejects(() => syncResults([{ id: 'a', outcome: 'maybe' }], ['a']), 'unknown result');
rejects(() => syncResults([], []), 'empty selection');
rejects(() => syncResults(items, Array.from({ length: SYNC_PAGE_SIZE + 1 }, (_, i) => String(i))), 'above cap');
equal(rangeForMonth('2024-02'), { from: '2024-02-01', to: '2024-02-29' }, 'leap month');
equal(wholeMonthOf('2024-11-01', '2024-11-30'), '2024-11', 'whole month');
equal(wholeMonthOf('2024-11-01', '2024-11-15'), '', 'partial range');
equal(validMonth('2024-13'), false, 'invalid month');
console.log('deliverySupport:', checks, 'checks passed');
