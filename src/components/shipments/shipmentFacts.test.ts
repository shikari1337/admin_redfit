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
  followUpKey, followUpLine, followUpWords, isMaskedPhone, latestFailedAtOf, noteAuthorOf, parcelFollowUpOf, parcelOrdersOf,
  customerAnswerLine, customerAnswerWords, ndrCustomerAnswerOf, ndrPendingOf, needsNdrAnswer, nextStep, NDR_PENDING_WORDS,
  shipTimeMs, shownPhoneOf, staffFirstName, type NdrAction,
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

// A re-attempt the courier has yet to confirm (TICKETS-29DEC S1): no success words, no request to answer again.
for (const a of NDR_ACTIONS) {
  const o = ndrOutcome({ carrier_notified: true, carrier_pending: true, carrier_action: a }, a, fmt);
  eq([o.notified, o.pending, o.text.endsWith(NDR_PENDING_WORDS), o.text.includes('Sent')], [true, true, true, false], `pending ${a}`);
}
eq(ndrOutcome({ carrier_notified: true, carrier_pending: false }, 'reattempt', fmt),
  { notified: true, pending: false, text: 'Sent to the courier', detail: null }, 'confirmed at once');
const askedAt = (hoursAgo: number, over: Record<string, unknown> = {}) => ({
  ...failed(NDR_ACTIONS),
  ndr_details: { actionTaken: 'reattempt', carrierPending: true, actionAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), ...over },
});
const waitingCourier = askedAt(1);
eq([ndrPendingOf(waitingCourier), needsNdrAnswer(waitingCourier), nextStep(waitingCourier)], [true, false, null], 'pending asks for nothing');
eq(ndrRefusal(waitingCourier, 'reattempt'), NDR_PENDING_WORDS, 'no second re-attempt while pending');
for (const a of NDR_ACTIONS) if (a !== 'reattempt') eq(ndrRefusal(waitingCourier, a), null, `${a} stays open while pending`);
for (const [what, s] of Object.entries({
  'a day old': askedAt(25), 'confirmed': askedAt(1, { carrierPending: false }), 'no readable time': askedAt(1, { actionAt: null }),
  'replaced by another day': askedAt(1, { actionTaken: 'reschedule' }), 'a newer failed try': { ...failed(NDR_ACTIONS), ndr_details: { history: [waitingCourier.ndr_details, {}] } },
})) {
  eq([ndrPendingOf(s), needsNdrAnswer(s), ndrRefusal(s, 'reattempt')], [false, true, null], `asks again: ${what}`);
}
eq(ndrPendingOf({ ...waitingCourier, status: 'in_transit' }), false, 'the courier moved the parcel');

for (const w of [NDR_PENDING_WORDS, noOpenCaseWords('2026-12-20T09:00:00.000Z', fmt), noOpenCaseWords(null, fmt)]) {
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

// ── Review 1: brackets and dots, the masked hover, note authors, failure times, the follow-up line ──

// A whole number written with brackets or dots still calls; an asterisk or a letter never does.
eq(shownPhoneOf('(098) 765.43210'), { text: '(098) 765.43210', tel: '09876543210' }, 'brackets and dots leave the link');
eq(shownPhoneOf('+91 (98765) 43210'), { text: '+91 (98765) 43210', tel: '+919876543210' }, 'a plus and brackets');
eq(shownPhoneOf('(98765) ***10')?.tel, null, 'brackets with an asterisk stay masked');
eq(shownPhoneOf('98765.4321x')?.tel, null, 'a letter never calls');
eq([shownPhoneOf('******3210'), shownPhoneOf('(98765) 4321'), shownPhoneOf('ask at the gate'), shownPhoneOf('9876543210'), null]
  .map(isMaskedPhone), [true, false, false, false, false], 'only a masked number explains why');

// Who wrote a note: the name first, then the e-mail, else "Staff", never "System".
eq([
  { author_name: 'Asha Rao', author_email: 'ravi@store.example' },
  { authorName: 'Meena', authorEmail: 'x@store.example' },
  { author_name: '  ', author_email: 'ravi.k@store.example' },
  { author_email: 'orders@store.example' },
  { author_email: '123@store.example' },
  {},
  null,
].map(noteAuthorOf), ['Asha', 'Meena', 'Ravi', 'Orders', 'Staff', 'Staff', 'Staff'], 'note authors');

// Times as the Ship server reads them: no zone is UTC, a bare date is its midnight, a number is milliseconds.
eq(shipTimeMs('2026-12-20T14:30:00.000Z'), Date.UTC(2026, 11, 20, 14, 30), 'a time with Z');
eq(shipTimeMs('2026-12-20T20:00:00+05:30'), Date.UTC(2026, 11, 20, 14, 30), 'a time with an offset');
eq(shipTimeMs('2026-12-20 14:30:00'), Date.UTC(2026, 11, 20, 14, 30), 'no zone reads as UTC');
eq(shipTimeMs('2026-12-20T14:30'), Date.UTC(2026, 11, 20, 14, 30), 'hours and minutes, no zone');
eq(shipTimeMs('2026-12-20'), Date.UTC(2026, 11, 20), 'a bare date is its midnight');
eq(shipTimeMs(Date.UTC(2026, 11, 20)), Date.UTC(2026, 11, 20), 'a number is milliseconds');
eq(['20/12/2026', 'Dec 20 2026', '2026-12-20X10:00', '', null, {}, Number.NaN].map(shipTimeMs),
  [null, null, null, null, null, null, null], 'not a time');

// The newest failed try, as the server works it out (an entry's at, else its raised_at, and the record's raisedAt).
const failedRow = { ndr_details: {
  raisedAt: '2026-12-18T08:00:00.000Z',
  history: [
    { attempt: 1, raised_at: '2026-12-19 09:00:00' },
    { attempt: 2, at: '2026-12-20T10:00:00.000Z', raised_at: '2026-12-21T10:00:00.000Z' },
    'Customer not available',
    { attempt: 3, at: 'garbled', raised_at: '2026-12-20T09:00:00.000Z' },
  ],
} };
eq(latestFailedAtOf(failedRow), '2026-12-20T10:00:00.000Z', 'an entry at wins over its own raised_at; zone-less is UTC');
eq(latestFailedAtOf({ ndrDetails: { raisedAt: '2026-12-22T07:00:00Z', history: [{ raised_at: '2026-12-21T07:00:00Z' }] } }),
  '2026-12-22T07:00:00.000Z', 'the record raisedAt when it is the newest');
eq(latestFailedAtOf({ ndr_details: { history: [{ reason: 'no time' }] } }), null, 'no time on the record');
eq([{}, { ndr_details: null }, { ndr_details: [] }, { ndr_details: 'text' }, null].map(latestFailedAtOf),
  [null, null, null, null, null], 'no record');

// The parcel's newest mark compares times as the server does (no zone is UTC, not the browser's own zone).
eq(parcelFollowUpOf(parcelOrdersOf({ orders: [
  { id: 'a', follow_up: { at: '2026-12-20T10:00:00+05:30', by_name: 'Asha' } },
  { id: 'b', follow_up: { at: '2026-12-20 06:00:00', by_name: 'Ravi' } },
] }))?.by, 'Ravi', 'the newest mark by the server clock');

// The follow-up line: both sides of the failed try, the same moment, no failure time, a saved mark not yet read.
const fmt2 = (iso: string) => (shipTimeMs(iso) === Date.UTC(2026, 11, 20, 9) ? '20 Dec 2026, 14:30' : 'later');
const markAt = (iso: string | null) => ({ at: iso, by: 'Asha Rao' });
const failedAt = '2026-12-20T10:00:00.000Z';
eq(followUpLine(markAt('2026-12-20T09:00:00.000Z'), { waiting: true, failedAt }, fmt2),
  { tone: 'due', text: 'Not followed up since the last failed try', last: 'Last: Asha, 20 Dec 2026, 14:30' },
  'a mark before the failed try is old');
eq(followUpLine(markAt('2026-12-20T09:59:59.999Z'), { waiting: true, failedAt }, fmt2)?.tone, 'due', 'a moment before is old');
eq(followUpLine(markAt('2026-12-20T10:00:00.000Z'), { waiting: true, failedAt }, fmt2),
  { tone: 'done', text: 'Followed up by Asha, later', last: null }, 'a mark at the same moment counts');
eq(followUpLine(markAt('2026-12-20 10:00:00'), { waiting: true, failedAt }, fmt2)?.tone, 'done', 'the same moment written without a zone');
eq(followUpLine(markAt('2026-12-20T10:00:01.000Z'), { waiting: true, failedAt }, fmt2)?.tone, 'done', 'a mark after counts');
eq(followUpLine(markAt('2026-12-20T09:00:00.000Z'), { waiting: true, failedAt: null }, fmt2)?.tone, 'done',
  'no failure time: any mark counts');
eq(followUpLine(markAt('2026-12-20T09:00:00.000Z'), { waiting: true }, fmt2)?.tone, 'done', 'failure time left out: any mark counts');
eq(followUpLine(markAt('2026-12-20T09:00:00.000Z'), { waiting: true, failedAt: 'garbled' }, fmt2)?.tone, 'done',
  'an unreadable failure time: any mark counts');
eq(followUpLine(markAt(null), { waiting: true, failedAt: null }, fmt2),
  { tone: 'due', text: 'Not followed up since the last failed try', last: 'Last: Asha' }, 'a mark with no time never counts');
eq(followUpLine(markAt('2026-12-20T09:00:00.000Z'), { waiting: false, failedAt }, fmt2)?.text, 'Followed up by Asha, 20 Dec 2026, 14:30',
  'a parcel not in failed delivery shows its mark');
eq(followUpLine(null, { waiting: true, failedAt }, fmt2), { tone: 'due', text: 'Not followed up yet', last: null }, 'no mark yet');
eq(followUpLine(null, { waiting: false, failedAt: null }, fmt2), null, 'nothing to say');
const old = markAt('2026-12-20T09:00:00.000Z');
eq(followUpLine(old, { waiting: true, failedAt, savedOver: followUpKey(old) }, fmt2),
  { tone: 'done', text: 'Followed up just now', last: null }, 'a confirmed save before the row is read again');
eq(followUpLine(null, { waiting: true, failedAt, savedOver: followUpKey(null) }, fmt2)?.text, 'Followed up just now',
  'a first mark saved, the read failed');
eq(followUpLine(markAt('2026-12-20T11:00:00.000Z'), { waiting: true, failedAt, savedOver: followUpKey(old) }, fmt2)?.text,
  'Followed up by Asha, later', 'the row holds the new mark: its own words');
eq(followUpLine(old, { waiting: true, failedAt, savedOver: null }, fmt2)?.tone, 'due', 'no save on this screen');
eq(followUpKey(null) === followUpKey({ at: null, by: null }), false, 'no mark differs from an empty mark');
for (const l of [followUpLine(old, { waiting: true, failedAt }, fmt2), followUpLine(null, { waiting: true, failedAt, savedOver: 'none' }, fmt2)]) {
  eq(/[\u2013\u2014\u2192\u2190\u00b7\u2022]/.test(`${l?.text} ${l?.last ?? ''}`), false, `plain words: ${l?.text}`);
}

// ── The customer's answer on the delivery help link (NDR-ASK-1) ──

const said = (request: Record<string, unknown>) => {
  const a = ndrCustomerAnswerOf({ provider_data: { ndr_customer_request: request } });
  return a && customerAnswerLine(a);
};
eq(said({ action: 'not_attempted', note: 'I was home' }), 'The courier did not come; I was home', 'the courier did not come');
eq(said({ action: 'refused' }), 'Refused the parcel', 'refused');
eq(said({ action: 'reschedule', date: '2026-12-31' }), 'Deliver on Dec 31, 2026', 'another day, the day as written');
eq(said({ action: 'reschedule' }), 'Deliver on another day', 'another day, no day recorded');
eq(said({ action: 'reattempt' }), 'Try again', 'try again');
eq(said({ action: 'change_phone', phone: '9876543210' }), 'New phone 9876543210', 'a new phone');
eq(said({ action: 'change_phone' }), 'New phone', 'a new phone, none recorded');
eq(said({ action: 'change_address', address: '1 A Road', landmark: 'the temple' }), 'New address: 1 A Road (landmark: the temple)', 'a new address');
eq(said({ action: 'change_address' }), 'New address', 'a new address, none recorded');
eq(said({}), 'Answered', 'no action recorded');
eq(['some_new_answer', 'constructor'].map(customerAnswerWords), ['Some new answer', 'Constructor'], 'an unknown answer is spelled out');

console.log(`shipmentFacts: ${checks} checks passed`);
