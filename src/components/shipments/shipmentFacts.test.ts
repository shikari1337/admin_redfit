/**
 * Tests for the failed delivery refusal words in shipmentFacts.ts: a disabled answer button says what it itself cannot
 * do (TICKET-DESK-24 A5a), and a refused request says why in plain words (A5b, GT-1062); the buyer's phone, the Followed
 * up mark and staff first names on the Growcord Ship list (A4, GT-1086).
 * The admin has no test runner, so this file runs on its own:
 *   npx esbuild src/components/shipments/shipmentFacts.test.ts --bundle --platform=node --outfile=<scratch>/shipmentFacts.test.js && node <scratch>/shipmentFacts.test.js
 * It throws on the first failure and prints "shipmentFacts: N checks passed" otherwise. The app never imports it.
 */
import {
  NDR_ACTIONS, NDR_DEFAULT_ACTIONS, ndrActionsFor, ndrOutcome, ndrRefusal, ndrRefusalFactsOf, ndrRefusalFactsOfError, noOpenCaseWords,
  followUpWords, parcelFollowUpOf, parcelOrdersOf, shownPhoneOf, staffFirstName, type NdrAction,
} from './shipmentFacts';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

const failed = (listed?: NdrAction[]) => ({
  status: 'ndr_failed_delivery', shipping_provider: 'growcord_ship', ...(listed ? { ndr_actions: listed } : {}),
});

// The server did not say what the courier takes: nothing is refused.
for (const a of NDR_ACTIONS) eq(ndrRefusal(failed(), a), null, `no list, ${a} is not refused`);

// The courier takes only a re-attempt: every other answer except a new phone is refused, in its own words.
const onlyRetry = failed(['reattempt']);
eq(ndrRefusal(onlyRetry, 'reattempt'), null, 'a listed answer is not refused');
eq(ndrRefusal(onlyRetry, 'change_phone'), null, 'a new phone is never refused');
eq(ndrRefusal(onlyRetry, 'rto'),
  'This courier takes no return request online: ask for it on the courier\'s own panel.', 'return names itself');
eq(ndrRefusal(onlyRetry, 'reschedule'),
  'This courier takes no request for another delivery day online: ask for it on the courier\'s own panel.', 'another day names itself');
eq(ndrRefusal(onlyRetry, 'change_address'),
  'This courier takes no new address online: ask for it on the courier\'s own panel.', 'new address names itself');
eq(ndrRefusal(failed(['rto']), 'reattempt'),
  'This courier takes no re-attempt online: ask for it on the courier\'s own panel.', 'try again keeps its words');

// Only the re-attempt sentence speaks of a re-attempt.
for (const a of NDR_ACTIONS) {
  const w = ndrRefusal(failed([]), a);
  if (w) eq(w.includes('re-attempt'), a === 'reattempt', `${a} speaks only of itself`);
}

// Plain words in every sentence a person reads: no dashes, arrows or dots as punctuation.
for (const a of NDR_ACTIONS) {
  const w = ndrRefusal(failed([]), a) ?? '';
  eq(/[\u2013\u2014\u2192\u2190\u00b7\u2022]/.test(w), false, `plain words: ${a}`);
}

// What the buttons offer today: an answer beyond the three defaults shows only when the courier lists it, so only a
// default answer can be shown disabled.
for (const listed of [[], ['reattempt'], ['reschedule', 'change_address'], ['rto', 'reschedule']] as NdrAction[][]) {
  for (const a of ndrActionsFor(failed(listed))) {
    if (ndrRefusal(failed(listed), a) !== null) eq(NDR_DEFAULT_ACTIONS.includes(a), true, `refused ${a} is a default`);
  }
}

// ── A refused request says why (TICKET-DESK-24 A5b, GT-1062) ──
const fmt = (iso: string) => (iso.startsWith('2026-12-20') ? '20 Dec 2026, 14:30' : '');
const NO_CASE_NOW = 'The courier has no failed delivery open for this parcel, so it cannot take this request now.';
const NEXT_TRY = 'You can send a new one after the courier\'s next failed attempt.';

// The 422's details, as ship shipments.rs ndr_refusal builds them.
eq(ndrRefusalFactsOf({ code: 'courier_no_open_case', carrier_reason_code: 'courier_no_open_case', last_accepted_at: '2026-12-20T09:00:00.000Z' }),
  { noOpenCase: true, lastAcceptedAt: '2026-12-20T09:00:00.000Z' }, '422 details read');
eq(ndrRefusalFactsOf({ code: 'courier_no_open_case' }), { noOpenCase: true, lastAcceptedAt: null }, 'code alone is enough');
eq(ndrRefusalFactsOf({ errors: [{ field: 'x' }] }), { noOpenCase: false, lastAcceptedAt: null }, 'another refusal');
eq(ndrRefusalFactsOf(null), { noOpenCase: false, lastAcceptedAt: null }, 'no details');
eq(ndrRefusalFactsOfError({ response: { data: { code: 'ship.unprocessable', message: 'Xpressbees refused', details: { code: 'courier_no_open_case' } } } }),
  { noOpenCase: true, lastAcceptedAt: null }, 'read from the http error');
eq(ndrRefusalFactsOfError({ response: { data: { code: 'courier_no_open_case' } } }), { noOpenCase: false, lastAcceptedAt: null },
  'the top level code is not the refusal code');
eq(ndrRefusalFactsOfError(new Error('Network Error')), { noOpenCase: false, lastAcceptedAt: null }, 'no answer at all');

// The words: three sentences with the earlier request's time, two without it or when the time cannot be read.
eq(noOpenCaseWords('2026-12-20T09:00:00.000Z', fmt),
  `${NO_CASE_NOW} Your earlier request was accepted on 20 Dec 2026, 14:30. ${NEXT_TRY}`, 'with the earlier request');
eq(noOpenCaseWords(null, fmt), `${NO_CASE_NOW} ${NEXT_TRY}`, 'without the earlier request');
eq(noOpenCaseWords('not a time', fmt), `${NO_CASE_NOW} ${NEXT_TRY}`, 'an unreadable time is left out');

// The phone route's 200 answer (CarrierActionView): saved, and why the courier was not told.
eq(ndrOutcome({ carrier_notified: false, carrier_action: 'change_phone', carrier_reason: 'No Courier Exception Available',
  carrier_reason_code: 'courier_no_open_case', last_accepted_at: null }, 'change_phone', fmt).text,
  `Saved, the courier was not told. ${NO_CASE_NOW} ${NEXT_TRY}`, 'phone refused, no open failed delivery');
eq(ndrOutcome({ carrier_notified: false, carrier_reason: 'Phone change not allowed', carrier_reason_code: null }, 'change_phone', fmt).text,
  'Saved, the courier was not told: Phone change not allowed', 'phone refused keeps the courier\'s words');
eq(ndrOutcome({ carrier_notified: false }, 'change_phone', fmt).text,
  'Saved, the courier was not told: the server gave no reason', 'an older server with no reason');
eq(ndrOutcome({ carrier_notified: true, carrier_action: 'change_phone' }, 'change_phone', fmt).notified, true, 'told the courier');

for (const w of [noOpenCaseWords('2026-12-20T09:00:00.000Z', fmt), noOpenCaseWords(null, fmt)]) {
  eq(/[\u2013\u2014\u2192\u2190\u00b7\u2022]/.test(w), false, `plain words: ${w}`);
}

// ── The buyer's phone, the Followed up mark and the notes (TICKET-DESK-24 A4, GT-1086) ──

// A whole number calls; a masked one is text only; none shows nothing.
eq(shownPhoneOf('9876543210'), { text: '9876543210', tel: '9876543210' }, 'a whole number');
eq(shownPhoneOf('+919876543210'), { text: '+919876543210', tel: '+919876543210' }, 'a whole number with a plus');
eq(shownPhoneOf('+91 98765-43210'), { text: '+91 98765-43210', tel: '+919876543210' }, 'spaces and hyphens leave the link');
eq(shownPhoneOf('******3210'), { text: '******3210', tel: null }, 'a masked number never calls');
eq(shownPhoneOf('98765*3210'), { text: '98765*3210', tel: null }, 'any asterisk is masked');
eq(shownPhoneOf('call me'), { text: 'call me', tel: null }, 'words never call');
eq(shownPhoneOf('12345'), { text: '12345', tel: null }, 'too short to be a phone');
eq(shownPhoneOf('9'.repeat(16)), { text: '9'.repeat(16), tel: null }, 'too long to be a phone');
eq([null, undefined, '', '   '].map(shownPhoneOf), [null, null, null, null], 'no phone, nothing');

// The row's orders[] (ship R2, R3), oldest first; an order with no id is left out.
const row = {
  orders: [
    { id: 'o1', _id: 'o1', order_id: 'SM-100', orderId: 'SM-100', customer_name: 'Asha', customer_phone: '******3210', notes_count: 2,
      follow_up: { at: '2026-12-20T10:00:00.000Z', by_name: 'Ravi Kumar' } },
    { id: 'o2', order_id: 'SM-101', customer_name: 'Asha', customer_phone: null, notes_count: 0,
      follow_up: { at: '2026-12-22T09:30:00.000Z', by_name: 'meena.s@store.example' } },
    { order_id: 'no id' },
    'o3',
  ],
};
const orders = parcelOrdersOf(row);
eq(orders.map((o) => o.id), ['o1', 'o2'], 'orders with an id');
eq(orders[0], { id: 'o1', number: 'SM-100', customerName: 'Asha', phone: { text: '******3210', tel: null }, notesCount: 2,
  followUp: { at: '2026-12-20T10:00:00.000Z', by: 'Ravi Kumar' } }, 'the first order read whole');
eq(parcelOrdersOf({ orders: [{ id: 'x' }] })[0], { id: 'x', number: null, customerName: null, phone: null, notesCount: null, followUp: null },
  'an older server: no count, no mark');
eq(parcelOrdersOf({}), [], 'no orders');

// The parcel's mark is the newest over its orders.
eq(parcelFollowUpOf(orders), { at: '2026-12-22T09:30:00.000Z', by: 'meena.s@store.example' }, 'the newest mark');
eq(parcelFollowUpOf(parcelOrdersOf({ orders: [{ id: 'x', follow_up: null }] })), null, 'no mark');

// Staff by first name only.
eq(['Ravi Kumar', '  asha  ', 'meena.s@store.example', 'ravi_k@store.example', 'orders@store.example', '123@x.example', '', null]
  .map(staffFirstName), ['Ravi', 'Asha', 'Meena', 'Ravi', 'Orders', null, null, null], 'first names');

// The mark in words.
const at = (iso: string) => (iso.startsWith('2026-12-22') ? '22 Dec 2026, 15:00' : '');
eq(followUpWords(parcelFollowUpOf(orders), at), 'Followed up by Meena, 22 Dec 2026, 15:00', 'who and when');
eq(followUpWords({ at: null, by: 'Ravi Kumar' }, at), 'Followed up by Ravi', 'who only');
eq(followUpWords({ at: '2026-12-22T09:30:00.000Z', by: null }, at), 'Followed up, 22 Dec 2026, 15:00', 'when only');
eq(followUpWords({ at: 'garbled', by: null }, at), 'Followed up', 'neither');
eq(followUpWords(null, at), null, 'not followed up');
eq(/[\u2013\u2014\u2192\u2190\u00b7\u2022]/.test(followUpWords(parcelFollowUpOf(orders), at) ?? ''), false, 'plain words: the mark');

console.log(`shipmentFacts: ${checks} checks passed`);
