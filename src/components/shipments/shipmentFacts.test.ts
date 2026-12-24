/**
 * Tests for the failed delivery refusal words in shipmentFacts.ts (TICKET-DESK-24 A5a): a disabled answer button says
 * what it itself cannot do, never another answer's words.
 * The admin has no test runner, so this file runs on its own:
 *   npx esbuild src/components/shipments/shipmentFacts.test.ts --bundle --platform=node --outfile=<scratch>/shipmentFacts.test.js && node <scratch>/shipmentFacts.test.js
 * It throws on the first failure and prints "shipmentFacts: N checks passed" otherwise. The app never imports it.
 */
import { NDR_ACTIONS, NDR_DEFAULT_ACTIONS, ndrActionsFor, ndrRefusal, type NdrAction } from './shipmentFacts';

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

console.log(`shipmentFacts: ${checks} checks passed`);
