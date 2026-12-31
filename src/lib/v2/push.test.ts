/**
 * Tests for the App notifications rules in lib/v2/push.ts. Run on its own, as lib/support.test.ts says.
 */
import {
  blankDraft, bodyOf, keyFileFacts, openPath, openRate, pushDays, pushKinds, reportWords, sendBlocker, sendSteps, targetOf,
  type Draft, type PushApp, type PushSend,
} from './push';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

const NOW = Date.parse('2026-12-31T10:00:00Z');
const app: PushApp = { id: 'a1', name: 'App', kind: 'android', status: 'active', key_id: 'k', bundle_id: 'in.x', site_origin: null, inbox_enabled: true };
const draft = (p: Partial<Draft>): Draft => ({ ...blankDraft, title: 'T', body: 'B', ...p });

eq(openPath({ opens: 'home', target: '' }), '/', 'home');
eq(openPath({ opens: 'product', target: 'arnica 30' }), '/product/arnica%2030', 'a product');
eq(openPath({ opens: 'brand', target: '' }), '', 'a brand not chosen');
for (const bad of ['//evil.example', 'https://evil.example', '/\\evil', 'deals', '/a b']) eq(openPath({ opens: 'path', target: bad }), '', `not a page: ${bad}`);
eq(openPath({ opens: 'path', target: '/blog/x?y=1' }), '/blog/x?y=1', 'a typed page');

eq(targetOf({ who: 'everyone', customerId: '', newDays: 7 }, NOW), { kind: 'all_subscribers' }, 'everyone');
eq(targetOf({ who: 'new', customerId: '', newDays: 7 }, NOW), { kind: 'filter', filter: { subscribed_after: '2026-12-24T00:00:00.000Z' } }, 'new people');

const b = bodyOf(app, draft({ opens: 'deals', title: ' T ' }), 'key', NOW);
eq(b.message, { title: 'T', body: 'B', url: '/deals', deep_link: '/deals', data: { app_path: '/deals', category: 'offer' } }, 'the message');
eq([b.kind, b.also_inbox, 'send_at' in b], ['campaign', true, false], 'a campaign, kept in the inbox, now');
eq(bodyOf({ ...app, kind: 'web' }, draft({}), 'key', NOW).also_inbox, false, 'the website has no inbox');

const ask = (p: Partial<Parameters<typeof sendBlocker>[0]>) =>
  sendBlocker({ app, ready: true, subscribers: 5, switches: { fanout: false, campaigns: false }, draft: draft({}), now: NOW, ...p });
eq(ask({}), null, 'ready to go');
eq(ask({ ready: false }), 'Finish the setup first.', 'no key');
eq(ask({ subscribers: 0 }), 'Nobody has notifications on yet.', 'nobody');
eq(ask({ subscribers: 0, draft: draft({ who: 'customer', customerId: 'c' }) }), null, 'one customer does not wait for the count');
eq(ask({ subscribers: 101 }), 'More than 100 people: turn on large sends first.', 'large');
eq(ask({ subscribers: 101, switches: null }), 'Could not read whether large sends are on. Reload the page, or ask an owner to send this.', 'large, and the switches could not be read');
eq(ask({ subscribers: 100, switches: null }), null, 'a small send does not need the switches');
eq(ask({ switches: null, draft: draft({ sendAt: '2026-12-31T11:00:00Z' }) })?.startsWith('Could not read whether scheduled'), true, 'a scheduled send needs them');
eq(ask({ switches: null, subscribers: null, loading: true }), 'Reading your store settings. One moment.', 'still loading is not a missing role');
eq(ask({ subscribers: null })?.startsWith('Could not read how many'), true, 'the count failed');
eq(ask({ draft: draft({ body: 'a'.repeat(1400) }) }), null, 'long English fits');
eq(ask({ draft: draft({ body: '\u0905'.repeat(650) }) }), 'This is too long for a phone. Shorten the message.', '650 Hindi letters do not fit twice');
eq(ask({ app: { ...app, kind: 'web' }, draft: draft({ body: '\u0905'.repeat(650) }) }), null, 'a browser carries them once');
eq(ask({ draft: draft({ sendAt: '2026-12-31T09:00:00Z' }) }), 'Choose a time that has not passed.', 'a past time');
eq(ask({ draft: draft({ sendAt: '2026-12-31T11:00:00Z' }) }), 'Turn on scheduled sends first.', 'scheduling is off');
eq(ask({ draft: draft({ image: 'http://x/y.png' }) }), 'The picture needs a full https address.', 'a plain http picture');

eq(reportWords({ send_id: 's', accepted: 1, no_device: 0, held: 2, refused: 0, inbox_items: 0 }, false), 'On its way to 1 device. 2 not sent, because of quiet hours. Send again after them to reach these people.', 'the report');
eq(reportWords({ send_id: 's', accepted: 0, no_device: 0, held: 2, refused: 0, inbox_items: 0 }, false).startsWith('Nothing went out now. 2 not sent'), true, 'all held');
eq(reportWords({ send_id: 's', accepted: 0, no_device: 0, held: 0, refused: 0, inbox_items: 0 }, false), 'Nothing new went out. The Sent tab shows what was sent.', 'a retry');
eq('problem' in keyFileFacts('nope'), true, 'not JSON');
eq('problem' in keyFileFacts('{"type":"authorized_user"}'), true, 'another key');
eq(keyFileFacts('{"type":"service_account","project_id":"p","client_email":"a","private_key":"k"}'), { project: 'p' }, 'the project');

const figures = {
  sends_by_day: [
    { day: '2026-12-30', kind: 'campaign', sends: 1, sent: 40, failed: 2, withheld: 3, shown: 0, clicked: 5 },
    { day: '2026-12-30', kind: 'transactional', sends: 2, sent: 2, failed: 0, withheld: 0, shown: 0, clicked: 1 },
    { day: '2026-12-31', kind: 'transactional', sends: 60, sent: 60, failed: 0, withheld: 0, shown: 0, clicked: 9 },
  ],
  devices_by_day: [{ day: '2026-12-29', joined: 3, left: 1 }],
};
const days = pushDays(figures, '2026-12-29', '2027-01-01');
eq(days.map((d) => d.day).join(), '2026-12-29,2026-12-30,2026-12-31,2027-01-01', 'every day once, across the year');
eq(JSON.stringify(days[1]), JSON.stringify({ day: '2026-12-30', sent: 42, clicked: 6, missed: 5, joined: 0, left: 0 }), 'the kinds of a day are added');
eq(days[0].joined - days[0].left, 2, 'devices land on their day');
eq(pushDays({}, '2026-12-31', '2026-12-31').length, 1, 'a server without days');
const wide = pushDays({}, '0026-01-01', '2026-12-31');
eq(`${wide.length} ${wide[wide.length - 1].day}`, '1100 2026-12-31', 'a mistyped year keeps the newest days');
eq(pushKinds(figures).map((k) => `${k.kind}:${k.sent}`).join(), 'transactional:62,campaign:40', 'by kind, most first');
eq(openRate({ sent: 0, clicked: 0 }), null, 'nothing sent has no rate');
eq(openRate({ sent: 200, clicked: 3 }), '1.5%', 'a small rate');
eq(openRate({ sent: 4, clicked: 1 }), '25%', 'a whole rate');
eq(sendSteps({ targeted: 5, sent: 3, clicked: 0, no_device: 0, refused: 2, held: 0, gone: 0, failed: 0 } as PushSend).map((x) => x.label).join(), 'Chosen,Sent,Opened,Said no or limit', 'only reasons that happened');

console.log(`push: ${checks} checks passed`);
