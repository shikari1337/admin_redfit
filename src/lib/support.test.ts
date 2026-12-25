/**
 * Tests for the ticket counts in lib/support.ts (TICKET-DESK-24 A3, GT-1078): the Open list counted per status in the
 * browser, the "200 or more" words when the list came back full, and the `?status=` a count opens.
 * The admin has no test runner, so this file runs on its own:
 *   npx esbuild src/lib/support.test.ts --bundle --platform=node --outfile=<scratch>/support.test.js && node <scratch>/support.test.js
 * It throws on the first failure and prints "support: N checks passed" otherwise. The app never imports it.
 */
import {
  OPEN_STATUSES, TICKET_LIST_CAP, isOpenStatus, openTicketCounts, openTotalText, statusText,
} from './support';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

// The four statuses of the Open list, in the order the dashboard shows them; closed is never one of them.
eq(OPEN_STATUSES, ['open', 'in_progress', 'waiting_store', 'resolved'], 'the Open list statuses');
eq(OPEN_STATUSES.map(statusText), ['Open', 'Growcord is working on it', 'Waiting for your reply', 'Solved'], 'the support page labels');
eq(['open', 'resolved', 'closed', '', null, 'OPEN', 'waiting'].map(isOpenStatus), [true, true, false, false, false, false, false], 'a ?status= is one of the four');

// An empty list: every count is zero and nothing is capped.
const none = openTicketCounts([]);
eq(none, { byStatus: { open: 0, in_progress: 0, waiting_store: 0, resolved: 0 }, total: 0, capped: false }, 'no tickets');
eq(openTotalText(none), '0 tickets', 'no tickets in words');

// A short list: counted per status; a status the page does not know is in the total only.
const few = openTicketCounts([
  { status: 'open' }, { status: 'waiting_store' }, { status: 'waiting_store' }, { status: 'resolved' },
  { status: 'in_progress' }, { status: 'escalated' },
]);
eq(few.byStatus, { open: 1, in_progress: 1, waiting_store: 2, resolved: 1 }, 'counted per status');
eq(few.total, 6, 'every row in the total');
eq(few.capped, false, 'a short list is whole');
eq(openTotalText(few), '6 tickets', 'six in words');
eq(openTotalText(openTicketCounts([{ status: 'open' }])), '1 ticket', 'one in words');

// A full list (the route's LIMIT 200): there may be more, and the words say so.
const full = openTicketCounts(Array.from({ length: TICKET_LIST_CAP }, (_, i) => ({ status: i % 2 ? 'open' : 'resolved' })));
eq(TICKET_LIST_CAP, 200, 'the list cap');
eq(full.capped, true, 'a full list is capped');
eq(full.byStatus.open + full.byStatus.resolved, 200, 'a full list still counted');
eq(openTotalText(full), '200 or more tickets', 'a full list in words');

// Plain words in everything a person reads.
for (const w of [...OPEN_STATUSES.map(statusText), openTotalText(full), openTotalText(few)]) {
  eq(/[\u2013\u2014\u2192\u2190\u00b7\u2022]/.test(w), false, `plain words: ${w}`);
}

console.log(`support: ${checks} checks passed`);
