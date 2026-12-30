/**
 * Tests for lib/ndrQueue.ts (lane NDR-ACT-1): the queue answer read safely, the words each state shows, and the
 * store setting read as the backend reads it (ship domain/ndr.rs AutoSetting::of: off unless true, hours 1 to 48).
 * The admin has no test runner, so this file runs on its own:
 *   npx esbuild src/lib/ndrQueue.test.ts --bundle --platform=node --outfile=<scratch>/ndrQueue.test.js && node <scratch>/ndrQueue.test.js
 * It throws on the first failure and prints "ndrQueue: N checks passed" otherwise. The app never imports it.
 */
import {
  NDR_AUTO_DEFAULTS, NDR_BUYER_DEFAULTS, answeredWords, autoStateWords, ndrAutoOf, ndrBuyerOf, ndrQueueOf, sinceWords,
} from './ndrQueue';
import { RETURN_KIND_WORDS, kindWords, returnAnsweredWords } from '../components/shipments/shipmentFacts';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

// The server's answer, as ship api/ndr_queue.rs gives it.
const q = ndrQueueOf({
  items: [
    {
      id: 'a', shipment_number: 'SH-1', awb: '123', courier: 'Delhivery', provider: 'shiprocket', status: 'ndr_failed_delivery',
      reason: 'Door step delivery not attempted', attempts: 2, attempt: 3, failed_at: '2026-12-04T06:00:00.000Z', hours_since: 3,
      kind: 'not_attempted', courier_no_try: 1, answered: false, auto_state: 'waiting', auto_due_at: '2026-12-04T18:00:00.000Z',
      auto_tries: 0, orders: [{ id: 'o1', order_id: 'SM-100', customer_name: 'Asha' }],
      complaint: { id: 'c1', status: 'raised', courier_ref: 'T-1' }, fake_suggested: true,
    },
    { id: '', reason: 'dropped: no id' },
    { id: 'b', kind: null, answered: true, answered_by: 'job', answer: 'reattempt', auto_state: 'sent' },
  ],
  total: 2, waiting: 1, open: 2, auto_reattempt: true, auto_after_hours: '12',
});
eq(q.items.length, 2, 'an item with no id is dropped');
eq(q.items[0].orders[0].orderId, 'SM-100', 'the order number');
eq(q.items[0].courierNoTry, 1, 'the courier did not try once');
eq(q.items[1].kind, 'other', 'no kind reads as other');
// FAKE-ATTEMPT-1: the complaint on the latest try and the server's suggestion.
eq(q.items[0].complaint, { id: 'c1', status: 'raised', courierRef: 'T-1', via: null, outcome: null }, 'the complaint on the row');
eq([q.items[0].fakeSuggested, q.items[1].fakeSuggested, q.items[1].complaint], [true, false, null], 'suggested, and none');
eq([q.items[0].attempt, q.items[1].attempt], [3, null], 'the latest try\'s number, apart from the count');
eq([q.waiting, q.autoReattempt, q.autoAfterHours], [1, true, 12], 'the counts and the setting');
eq(ndrQueueOf(null).items, [], 'no answer is an empty queue');
eq(ndrQueueOf(null).autoReattempt, false, 'no answer: the automatic re-attempt reads as off');

// Words.
eq(kindWords('not_attempted'), 'Courier did not try', 'the courier did not try');
eq(kindWords('buyer_cancelled'), RETURN_KIND_WORDS.buyer_cancelled, 'a code cancellation');
eq(kindWords('something new'), RETURN_KIND_WORDS.other, 'an unknown kind');
// Every kind THE classifier (ship domain/ndr.rs Kind::code) answers has its words.
for (const k of ['not_reachable', 'not_available', 'future_date', 'not_attempted', 'refused', 'buyer_cancelled', 'address', 'out_of_area', 'other']) {
  eq(typeof RETURN_KIND_WORDS[k], 'string', `words for ${k}`);
}
eq(returnAnsweredWords('auto'), 'answered automatically', 'a return answered only by the automatic re-attempt');
eq(sinceWords(0), 'Failed less than an hour ago', 'under an hour');
eq(sinceWords(1), 'Failed 1 hour ago', 'one hour');
eq(sinceWords(30), 'Failed 30 hours ago', 'hours under two days');
eq(sinceWords(73), 'Failed 3 days ago', 'days after two');
eq(sinceWords(null), 'Failed, time not known', 'no time');
eq(answeredWords({ answered: false, answeredBy: null }), null, 'nobody answered');
eq(answeredWords({ answered: true, answeredBy: 'job' }), 'Answered automatically', 'the job');
eq(answeredWords({ answered: true, answeredBy: 'customer' }), 'Answered by the buyer', 'the buyer');
eq(answeredWords({ answered: true, answeredBy: 'courier panel' }), 'Answered on the courier\'s own panel', 'the courier panel');
eq(answeredWords({ answered: true, answeredBy: 'asha@store.in' }), 'Answered by asha@store.in', 'a person of the store');
const fmt = (iso: string) => `at(${iso})`;
eq(autoStateWords({ autoState: 'waiting', autoDueAt: 'T', autoWords: null, autoTries: 0 }, fmt), 'Automatic re-attempt at at(T) if nobody answers', 'waiting');
eq(autoStateWords({ autoState: 'refused', autoDueAt: null, autoWords: 'Not allowed', autoTries: 1 }, fmt), 'The courier refused the automatic re-attempt: Not allowed', 'refused');
eq(autoStateWords({ autoState: 'off', autoDueAt: 'T', autoWords: null, autoTries: 0 }, fmt), null, 'off says nothing on the row');
eq(String(autoStateWords({ autoState: 'unsure', autoDueAt: null, autoWords: null, autoTries: 1 }, fmt)).includes('may have taken it'), true, 'unsure');
eq(autoStateWords({ autoState: 'answered', autoDueAt: null, autoWords: null, autoTries: 0 }, fmt), null, 'answered says nothing more');

// The setting, read as the backend reads it.
eq(ndrAutoOf(undefined), NDR_AUTO_DEFAULTS, 'unset: off, 12 hours');
eq(ndrAutoOf({ reattempt: true, afterHours: 6 }), { reattempt: true, afterHours: 6 }, 'set');
eq(ndrAutoOf({ reattempt: 'true', afterHours: '200' }), { reattempt: true, afterHours: 48 }, 'text, hours capped');
eq(String(autoStateWords({ autoState: 'too_old', autoDueAt: null, autoWords: null, autoTries: 0 }, fmt)).includes('72 hours'), true, 'too old');
eq(ndrAutoOf({ reattempt: 'yes', afterHours: 0 }), { reattempt: false, afterHours: 1 }, 'only true switches it on; at least 1 hour');

// The buyer's two switches: on unless the store set them off.
const bothOn = { buyerComplaint: true, buyerRefusalRto: true };
eq(NDR_BUYER_DEFAULTS, bothOn, 'buyer defaults');
eq(ndrBuyerOf(undefined), bothOn, 'no setting: on');
eq(ndrBuyerOf({ reattempt: true }), bothOn, 'buyer fields unset: on');
eq(ndrBuyerOf({ buyerComplaint: false, buyerRefusalRto: false }), { buyerComplaint: false, buyerRefusalRto: false }, 'stored false: off');
eq(ndrBuyerOf({ buyerComplaint: ' False ', buyerRefusalRto: 'false' }), { buyerComplaint: false, buyerRefusalRto: false }, 'text false: off');
eq(ndrBuyerOf({ buyerComplaint: false }), { buyerComplaint: false, buyerRefusalRto: true }, 'each on its own');
eq(ndrBuyerOf({ buyerComplaint: 0, buyerRefusalRto: 'yes' }), bothOn, 'malformed: on');

// Every word shown is plain: no dashes, arrows or symbols.
const shown = [
  ...Object.values(RETURN_KIND_WORDS),
  ...[0, 1, 30, 73].map(sinceWords),
  ...['due', 'waiting', 'sent', 'refused', 'unsure', 'gave_up', 'not_eligible', 'not_offered', 'too_old']
    .map((s) => autoStateWords({ autoState: s, autoDueAt: 'T', autoWords: null, autoTries: 3 }, fmt) ?? ''),
];
for (const w of shown) eq(/[–—→←·•%&]/.test(w), false, `plain words: ${w}`);

console.log(`ndrQueue: ${checks} checks passed`);
