/**
 * Tests for lib/fakeAttempt.ts (lane FAKE-ATTEMPT-1): the complaint answers read safely (camel and snake keys, the list
 * as {items, total, counts} or as a list), the chip each state shows, the Delhivery AWB groups, the report body, and
 * plain words only. The admin has no test runner, so this file runs on its own:
 *   npx esbuild src/lib/fakeAttempt.test.ts --bundle --platform=node --outfile=<scratch>/fakeAttempt.test.js && node <scratch>/fakeAttempt.test.js
 * It throws on the first failure and prints "fakeAttempt: N checks passed" otherwise. The app never imports it.
 */
import {
  COMPLAINT_FILTERS, COMPLAINT_OUTCOMES, FAKE_TEXT_NOTE, REATTEMPT_IN_ESCALATION_NOTE, complaintChip, complaintCountsOf,
  complaintForAttempt, complaintListOf, complaintOf, complaintRefOf, complaintTextOf, delhiveryAwbBatches, fakeAttemptBody,
  fakeReportAllowed, isOpenComplaint, proofUrlOk, reportReplyOf,
} from './fakeAttempt';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

// One complaint, as the plan's Store API names it.
const c = complaintOf({
  id: 'c1', shipmentId: 's1', orderNumber: 'SM-100', awb: '123', carrier: 'delhivery', carrierName: 'Delhivery', via: 'own',
  attempt: 2, tryAt: '2026-12-04T06:00:00.000Z', tryReason: 'Door step delivery not attempted', tryKind: 'not_attempted',
  note: 'Buyer was home', status: 'needs_hand', courierRef: null, text: 'AWB 123: the courier did not come.',
  byHand: { panelUrl: 'https://one.delhivery.com', steps: ['Open Support', 'Raise Issue', ''] }, reportedBy: 'asha@store.in',
  reattemptAsked: true,
});
eq(c?.attempt, 2, 'the try');
eq(c?.byHand, { panelUrl: 'https://one.delhivery.com', steps: ['Open Support', 'Raise Issue'] }, 'the panel and its steps, blanks dropped');
eq(c?.reattemptAsked, true, 'a re-attempt asked');
eq(complaintOf({ id: '' }), null, 'no id: nothing');
eq(complaintOf(null), null, 'no answer: nothing');
// Snake keys read the same.
eq(complaintOf({ id: 'c2', shipment_id: 's2', courier_ref: 'T-9', status: 'raised' })?.courierRef, 'T-9', 'a snake key');
// Growcord Ship's parcels never show a courier panel, whatever the answer holds.
eq(complaintOf({ id: 'c3', via: 'growcord_ship', status: 'needs_hand', byHand: { panelUrl: 'https://x', steps: ['a'] } })?.byHand, null, 'no panel for Growcord Ship');
// A panel link that is not a web address is not offered.
eq(complaintOf({ id: 'c4', byHand: { panelUrl: 'javascript:alert(1)', steps: [] } })?.byHand, null, 'only web links');

// The queue's complaint.
eq(complaintRefOf({ id: 'c1', status: 'raised', courier_ref: 'T-1' }), { id: 'c1', status: 'raised', courierRef: 'T-1', via: null, outcome: null }, 'the queue row complaint');
eq(complaintRefOf(null), null, 'no complaint on the row');

// The list, as {items, total, counts} or as a list carrying them.
const l = complaintListOf({ items: [{ id: 'a', status: 'queued' }, { id: '' }], total: 7, counts: { queued: 2, needs_hand: 3, raised: 1, closed: 4 } });
eq(l.items.length, 1, 'an item with no id is dropped');
eq(l.total, 7, 'the total');
eq(l.counts, { open: 6, needs_hand: 3, raised: 1, closed: 4, all: 10 }, 'open and all added up when not given');
const arr = Object.assign([{ id: 'x', status: 'closed' }], {});
Object.defineProperty(arr, 'total', { value: 3, enumerable: false });
Object.defineProperty(arr, 'counts', { value: { open: 2, all: 3, closed: 1 }, enumerable: false });
eq(complaintListOf(arr).total, 3, 'the list form keeps its total');
eq(complaintListOf(arr).counts?.open, 2, 'open as given');
eq(complaintListOf(null), { items: [], total: 0, counts: null }, 'no answer is an empty list');
eq(complaintCountsOf('x'), null, 'no counts');

// Open, per try.
eq(isOpenComplaint('needs_hand'), true, 'needs a person is open');
eq(isOpenComplaint('closed'), false, 'closed');
const list = complaintListOf({ items: [
  { id: 'old', attempt: 1, status: 'closed' }, { id: 'new', attempt: 1, status: 'raised' }, { id: 'two', attempt: 2, status: 'closed' },
] }).items;
eq(complaintForAttempt(list, 1)?.id, 'new', 'the open one first');
eq(complaintForAttempt(list, 2)?.id, 'two', 'else the closed one');
eq(complaintForAttempt(list, 3), null, 'no complaint on that try');
eq(fakeReportAllowed('ndr_failed_delivery'), true, 'a failed delivery');
eq(fakeReportAllowed('delivered'), false, 'delivered');
eq(fakeReportAllowed('rto_delivered'), false, 'returned');
eq(fakeReportAllowed('rto_in_transit'), false, 'on its way back: any rto is refused');
eq(fakeReportAllowed('rto_failed'), false, 'lost on the way back');
eq(fakeReportAllowed('returned'), false, 'returned to the store');
eq(fakeReportAllowed('out_for_delivery'), true, 'still on its way');

// The words before Confirm (GET .../ndr/fake-attempt/text), as complaints.rs ComplaintTextView answers them.
eq(complaintTextOf({ text: 'Fake delivery attempt on AWB 1.', via: 'own', byHand: { panelUrl: 'https://one.delhivery.com', steps: ['Support'] }, reattemptInEscalation: false }),
  { text: 'Fake delivery attempt on AWB 1.', via: 'own', byHand: { panelUrl: 'https://one.delhivery.com', steps: ['Support'] }, reattemptInEscalation: false }, 'the words and the panel');
eq(complaintTextOf({ text: 'x', via: 'growcord_ship', byHand: { panelUrl: 'https://x', steps: ['a'] }, reattemptInEscalation: false })?.byHand, null, 'never a panel for Growcord Ship');
eq(complaintTextOf({ text: 'x', via: 'own', byHand: null, reattemptInEscalation: true })?.reattemptInEscalation, true, 'the re-attempt goes inside the escalation');
eq(complaintTextOf({ text: '  ' }), null, 'no words: nothing to confirm');

// The report's answer: {complaint, reattempt}; the courier's refusal words in reattempt.message.
const rr = reportReplyOf({ complaint: { id: 'c9', status: 'queued', reattemptInEscalation: false },
  reattempt: { asked: true, ok: false, inEscalation: false, message: 'The courier did not take the re-attempt: NDR closed.' } });
eq([rr.complaint?.id, rr.reattempt], ['c9', { asked: true, ok: false, inEscalation: false, message: 'The courier did not take the re-attempt: NDR closed.' }], 'the complaint and the refusal words');
eq(reportReplyOf({ complaint: { id: 'c8' }, reattempt: null }).reattempt, null, 'no re-attempt asked');
eq(reportReplyOf({ id: 'c7', status: 'queued' }).complaint?.id, 'c7', 'a bare complaint still reads');

// The chips.
eq(complaintChip({ status: 'raised', courierRef: 'T-1' }).label, 'Raised with the courier, ref T-1', 'raised with its reference');
eq(complaintChip({ status: 'needs_hand', via: 'growcord_ship' }).label, 'Growcord Ship is raising it', 'Growcord Ship raises it');
eq(complaintChip({ status: 'needs_hand', via: 'own' }).tone, 'warn', 'own account: a person raises it');
eq(complaintChip({ status: 'closed', outcome: 'upheld' }), { label: 'Closed, upheld', tone: 'good', title: 'The complaint is closed.' }, 'closed upheld');
eq(complaintChip({ status: 'closed', outcome: 'rejected' }).tone, 'bad', 'closed rejected');
eq(complaintChip({ status: 'something_new' }).label, 'Something new', 'an unknown state in words');

// Delhivery's Raise Issue: open own-account AWBs, each once, in tens.
const many = complaintListOf({ items: Array.from({ length: 23 }, (_, k) => ({
  id: `d${k}`, awb: `A${k % 21}`, carrier: 'delhivery', via: 'own', status: 'needs_hand',
})).concat([
  { id: 'gs', awb: 'G1', carrier: 'delhivery', via: 'growcord_ship', status: 'needs_hand' },
  { id: 'sr', awb: 'S1', carrier: 'shiprocket', via: 'own', status: 'needs_hand' },
  { id: 'rz', awb: 'R1', carrier: 'delhivery', via: 'own', status: 'raised' },
]) }).items;
const b = delhiveryAwbBatches(many);
eq(b.map((x) => x.length), [10, 10, 1], 'tens, each AWB once');
eq(b.flat().includes('G1') || b.flat().includes('S1') || b.flat().includes('R1'), false, 'only own Delhivery waiting for a person');

// The report's body.
eq(fakeAttemptBody(2, true, '  ', ''), { attempt: 2, reattempt: true }, 'blanks left out');
eq(fakeAttemptBody(1, false, ' came at night ', ' https://x/y.jpg '), { attempt: 1, reattempt: false, note: 'came at night', proofImageUrl: 'https://x/y.jpg' }, 'note and proof trimmed');
eq(proofUrlOk('https://cdn/x.png'), true, 'a web link');
eq(proofUrlOk('ftp://x'), false, 'not a web link');

// Every word shown is plain: no dashes, arrows or symbols.
const shown = [
  FAKE_TEXT_NOTE,
  REATTEMPT_IN_ESCALATION_NOTE,
  ...COMPLAINT_FILTERS.flatMap((f) => [f.label, f.title]),
  ...COMPLAINT_OUTCOMES.map((o) => o.label),
  ...['queued', 'sending', 'raised', 'needs_hand', 'failed', 'answered', 'closed'].flatMap((s) => {
    const own = complaintChip({ status: s, via: 'own', outcome: 'no_answer' });
    const gs = complaintChip({ status: s, via: 'growcord_ship' });
    return [own.label, own.title, gs.label, gs.title];
  }),
];
for (const w of shown) eq(/[–—→←·•%&]/.test(w), false, `plain words: ${w}`);

console.log(`fakeAttempt: ${checks} checks passed`);
