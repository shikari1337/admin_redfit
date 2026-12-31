/**
 * App and website notifications (`/api/v2/push`), one typed call each, and the rules the App notifications page follows.
 * The suite's own push page (`ecom/suite/apps/comms`) speaks to the same routes; this one adds the phone app: its
 * Firebase key, the page a tap opens, the inbox copy, a time to send, and a choice of who gets it.
 *
 * What a tap opens is ONE path for both: the website and the app share their addresses (`/product/<slug>`, `/deals`,
 * `/account/orders`). A phone reads it from `data.app_path` (homeomed_app `core/push`, and Push's own inbox item
 * keeps the same data), a browser from `url`.
 */
import { listMeta, v2call } from './http';

const P = '/api/v2/push';

export type PushKind = 'web' | 'android' | 'ios';
export interface PushApp {
  id: string; name: string; kind: PushKind; status: 'active' | 'paused'; key_id: string | null;
  bundle_id: string | null; site_origin: string | null; inbox_enabled: boolean;
}
export interface PushHealth { key_state: string; key_detail: string | null; subscribers_active: number; subscribers_total: number }
export interface PushFigures {
  subscribers_active: number; subscribers_total: number; new_subscriptions: number; unsubscribes: number;
  sends: number; sent: number; shown: number; clicked: number; failed: number; gone: number; held: number; refused: number;
  /** Store days with a send, by kind, and with a device joining or leaving; absent from a server before v2.0.87. */
  sends_by_day?: PushDaySends[]; devices_by_day?: PushDayDevices[];
}
export interface PushDaySends { day: string; kind: string; sends: number; sent: number; failed: number; withheld: number; shown: number; clicked: number }
export interface PushDayDevices { day: string; joined: number; left: number }
export interface PushSend {
  id: string; app_id: string; kind: string; purpose: string; status: string; status_detail: string | null;
  message: { title?: string; body?: string; url?: string } | null;
  targeted: number; no_device: number; accepted: number; sent: number; clicked: number; failed: number; gone: number; held: number; refused: number;
  scheduled_for: string | null; created_at: string;
}
export interface SendReport { send_id: string | null; accepted: number; no_device: number; held: number; refused: number; inbox_items: number }
export interface PushSwitches { fanout: boolean; campaigns: boolean }

export const KIND_WORDS: Record<PushKind, string> = { web: 'Website', android: 'Android app', ios: 'iPhone app' };
export const appWords = (a: Pick<PushApp, 'name' | 'kind'>): string => (a.name === KIND_WORDS[a.kind] ? a.name : `${KIND_WORDS[a.kind]}: ${a.name}`);

/* ── calls ─────────────────────────────────────────────────────────────── */

export const listPushApps = () => v2call<PushApp[]>('GET', `${P}/apps`, { params: { limit: 50 } });
export const pushHealth = (id: string) => v2call<PushHealth>('GET', `${P}/apps/${id}/health`);
/** Without days, the last 30; without an app, all of them. */
export const pushFigures = (appId?: string, range: { from?: string; to?: string } = {}) =>
  v2call<PushFigures>('GET', `${P}/analytics`, { params: { app_id: appId || undefined, from: range.from, to: range.to } });
export const cancelPushSend = (id: string) => v2call<PushSend>('POST', `${P}/sends/${id}/cancel`, { data: {} });
export const createWebKeys = (id: string) => v2call('POST', `${P}/apps/${id}/keys`, { data: { mode: 'create' } });
export const attachFirebaseKey = (id: string, fileText: string) =>
  v2call('POST', `${P}/apps/${id}/keys`, { data: { mode: 'firebase', service_account: fileText } });
export const createAndroidApp = (name: string, packageName: string, projectId: string) =>
  v2call<PushApp>('POST', `${P}/apps`, {
    data: { name, kind: 'android', bundle_id: packageName, fcm_project_id: projectId, inbox_enabled: true },
  });
export const setInbox = (id: string, on: boolean) => v2call<PushApp>('PATCH', `${P}/apps/${id}`, { data: { inbox_enabled: on } });
export const sendPush = (body: PushBody) => v2call<SendReport>('POST', `${P}/sends`, { data: body });

export async function listPushSends(appId: string | undefined, page: number, pageSize: number): Promise<{ rows: PushSend[]; total: number }> {
  const rows = await v2call<PushSend[]>('GET', `${P}/sends`, { params: { app_id: appId, limit: pageSize, offset: (page - 1) * pageSize } });
  return { rows: [...rows], total: Number(listMeta(rows).total ?? rows.length) };
}

/* ── the figures ───────────────────────────────────────────────────────── */

/** What each kind of notification is, in the owner's words. */
const SEND_KINDS: Record<string, string> = {
  campaign: 'Offers and news', transactional: 'Orders and account', internal: 'Staff alerts', test: 'Tests', silent: 'Silent updates',
};
export const sendKindWords = (kind: string): string => SEND_KINDS[kind] ?? kind.replace(/_/g, ' ');

export interface PushDay { day: string; sent: number; clicked: number; missed: number; joined: number; left: number }

/** At most this many days are drawn, the newest, so a mistyped year cannot make a million of them. */
const MAX_DAYS = 1100;

/** Every day of the period once, a day with nothing as 0 (the server sends only days with something). */
export function pushDays(f: Pick<PushFigures, 'sends_by_day' | 'devices_by_day'>, from: string, to: string): PushDay[] {
  const out = new Map<string, PushDay>();
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Math.max(Date.parse(`${from}T00:00:00Z`), end - (MAX_DAYS - 1) * 86_400_000); t <= end; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.set(day, { day, sent: 0, clicked: 0, missed: 0, joined: 0, left: 0 });
  }
  for (const r of f.sends_by_day ?? []) {
    const d = out.get(r.day);
    if (d) { d.sent += r.sent; d.clicked += r.clicked; d.missed += r.failed + r.withheld; }
  }
  for (const r of f.devices_by_day ?? []) {
    const d = out.get(r.day);
    if (d) { d.joined += r.joined; d.left += r.left; }
  }
  return [...out.values()];
}

export interface PushKindRow { kind: string; sends: number; sent: number; clicked: number; missed: number }

/** The period by kind of notification, most sent first. */
export function pushKinds(f: Pick<PushFigures, 'sends_by_day'>): PushKindRow[] {
  const out = new Map<string, PushKindRow>();
  for (const r of f.sends_by_day ?? []) {
    const k = out.get(r.kind) ?? { kind: r.kind, sends: 0, sent: 0, clicked: 0, missed: 0 };
    k.sends += r.sends; k.sent += r.sent; k.clicked += r.clicked; k.missed += r.failed + r.withheld;
    out.set(r.kind, k);
  }
  return [...out.values()].sort((a, b) => b.sent - a.sent || a.kind.localeCompare(b.kind));
}

/** Opened out of sent; null when nothing was sent, so 0% is never shown for "not tried". */
export function openRate(p: { sent: number; clicked: number }): string | null {
  if (p.sent <= 0) return null;
  const n = (p.clicked / p.sent) * 100;
  return `${n > 0 && n < 10 ? n.toFixed(1) : Math.round(n)}%`;
}

/** What became of one notification, step by step; a reason nobody had is left out. */
export function sendSteps(s: PushSend): { label: string; value: number }[] {
  const always = [{ label: 'Chosen', value: s.targeted }, { label: 'Sent', value: s.sent }, { label: 'Opened', value: s.clicked }];
  const reasons = [
    { label: 'No device', value: s.no_device },
    { label: 'Said no or limit', value: s.refused },
    { label: 'Quiet hours', value: s.held },
    { label: 'App removed', value: s.gone },
    { label: 'Not delivered', value: s.failed },
  ];
  return [...always, ...reasons.filter((r) => r.value > 0)];
}

/* ── the message being written ─────────────────────────────────────────── */

export type OpensKind = 'home' | 'deals' | 'cart' | 'orders' | 'product' | 'category' | 'brand' | 'path';
export type WhoKind = 'everyone' | 'signed_in' | 'new' | 'customer';

export interface Draft {
  title: string; body: string; image: string;
  opens: OpensKind;
  /** The product, category or brand address word, or the typed path. */
  target: string;
  who: WhoKind; customerId: string; newDays: number;
  inbox: boolean;
  /** ISO, or '' for now. */
  sendAt: string;
}

export const blankDraft: Draft = {
  title: '', body: '', image: '', opens: 'home', target: '', who: 'everyone', customerId: '', newDays: 7, inbox: true, sendAt: '',
};

export const OPENS: { key: OpensKind; label: string }[] = [
  { key: 'home', label: 'Home' },
  { key: 'product', label: 'A product' },
  { key: 'category', label: 'A category' },
  { key: 'brand', label: 'A brand' },
  { key: 'deals', label: 'Deals' },
  { key: 'cart', label: 'Their cart' },
  { key: 'orders', label: 'Their orders' },
  { key: 'path', label: 'Another page' },
];

const FIXED: Partial<Record<OpensKind, string>> = { home: '/', deals: '/deals', cart: '/cart', orders: '/account/orders' };

/** The path a tap opens; '' while the choice is not finished or is not a page of this store. */
export function openPath(d: Pick<Draft, 'opens' | 'target'>): string {
  const fixed = FIXED[d.opens];
  if (fixed) return fixed;
  const t = d.target.trim();
  if (!t) return '';
  if (d.opens !== 'path') return `/${d.opens}/${encodeURIComponent(t)}`;
  // A page of the store only: never another site ("//x", "https://x") and nothing with a space.
  return /^\/(?![/\\])[^\s\\]*$/.test(t) ? t : '';
}

export type PushTarget =
  | { kind: 'all_subscribers' }
  | { kind: 'customer'; customer_id: string }
  | { kind: 'filter'; filter: { signed_in?: boolean; subscribed_after?: string } };

export interface PushBody {
  app_id: string; target: PushTarget; kind: 'campaign'; idempotency_key: string; also_inbox: boolean; send_at?: string;
  message: { title: string; body: string; url: string; deep_link?: string; image?: string; data: { app_path: string; category: string } };
}

/** Whole days, so a second try with the same key asks for the same people. */
function daysBefore(now: number, days: number): string {
  const day = 86_400_000;
  return new Date((Math.floor(now / day) - days) * day).toISOString();
}

/** A refusal of this page's own, shaped so `errorText` says it as it is (not "could not reach the server"). */
export function pageProblem(message: string): Error {
  return Object.assign(new Error(message), { response: { status: 422, data: { code: 'push.page', message } } });
}

export function targetOf(d: Pick<Draft, 'who' | 'customerId' | 'newDays'>, now: number): PushTarget {
  if (d.who === 'customer') return { kind: 'customer', customer_id: d.customerId };
  if (d.who === 'signed_in') return { kind: 'filter', filter: { signed_in: true } };
  if (d.who === 'new') return { kind: 'filter', filter: { subscribed_after: daysBefore(now, d.newDays) } };
  return { kind: 'all_subscribers' };
}

/** Always a campaign: consent, quiet hours and the weekly limit apply, whoever it is for. */
export function bodyOf(app: Pick<PushApp, 'id' | 'kind' | 'inbox_enabled'>, d: Draft, key: string, now: number): PushBody {
  const path = openPath(d);
  return {
    app_id: app.id,
    target: targetOf(d, now),
    kind: 'campaign',
    idempotency_key: key,
    also_inbox: d.inbox && app.inbox_enabled && app.kind !== 'web',
    ...(d.sendAt ? { send_at: d.sendAt } : {}),
    message: {
      title: d.title.trim(),
      body: d.body.trim(),
      url: path,
      ...(app.kind === 'web' ? {} : { deep_link: path }),
      ...(d.image.trim() ? { image: d.image.trim() } : {}),
      data: { app_path: path, category: 'offer' },
    },
  };
}

/** Google's and Apple's limit for one phone message, and what Push's own fields take of it at most. */
const PHONE_BYTES = 4096;
const OWN_BYTES = 800;

/**
 * How many bytes too long the message is, or 0. A phone message carries the words twice (what the phone shows, and
 * Push's own copy for the app), a browser's once; a Hindi letter is three bytes. One that is too long is refused for
 * every device, and Push would then count those devices as broken, so it never leaves this page.
 */
export function tooLongBy(kind: PushKind, d: Pick<Draft, 'title' | 'body' | 'image' | 'opens' | 'target'>): number {
  const bytes = (s: string) => new TextEncoder().encode(JSON.stringify(s.trim())).length;
  const words = bytes(d.title) + bytes(d.body) + bytes(d.image);
  return Math.max(0, words * (kind === 'web' ? 1 : 2) + bytes(openPath(d)) * 3 + OWN_BYTES - PHONE_BYTES);
}

const READING = 'Reading your store settings. One moment.';

/** What still stops the send, in words; null when it can go. */
export function sendBlocker(p: {
  app: PushApp; ready: boolean; subscribers: number | null; switches: PushSwitches | null; draft: Draft; now: number;
  /** The count or the switches are still being read. */
  loading?: boolean;
}): string | null {
  const { app, draft: d, switches: s } = p;
  if (app.status !== 'active') return 'Notifications are paused here.';
  if (!p.ready) return p.loading ? READING : 'Finish the setup first.';
  if (!d.title.trim() || !d.body.trim()) return 'Write a title and a message.';
  if (d.image.trim() && !/^https:\/\//i.test(d.image.trim())) return 'The picture needs a full https address.';
  if (!openPath(d)) return d.opens === 'path' ? 'Type a page of your store, starting with /.' : `Choose the ${d.opens}.`;
  if (tooLongBy(app.kind, d) > 0) return 'This is too long for a phone. Shorten the message.';
  if (d.who === 'customer' && !d.customerId) return 'Choose the customer.';
  if (d.sendAt) {
    const at = Date.parse(d.sendAt);
    if (!Number.isFinite(at) || at <= p.now) return 'Choose a time that has not passed.';
    if (!s) return p.loading ? READING : 'Could not read whether scheduled sends are on. Reload the page, or ask an owner to schedule this.';
    if (!s.campaigns) return 'Turn on scheduled sends first.';
  }
  if (d.who === 'customer') return null;
  const n = p.subscribers;
  if (n === 0) return 'Nobody has notifications on yet.';
  if (p.loading && (n === null || !s)) return READING;
  if (n === null) return 'Could not read how many people have notifications on. Reload the page.';
  if (n > 100 && !s) return 'Could not read whether large sends are on. Reload the page, or ask an owner to send this.';
  if (s) {
    if (n > 1000 && !s.campaigns) return 'More than 1,000 people: turn on scheduled sends first.';
    if (n > 100 && !s.fanout) return 'More than 100 people: turn on large sends first.';
  }
  return null;
}

export function reportWords(r: SendReport, scheduled: boolean): string {
  if (scheduled) return 'Scheduled. It is listed under Sent, where it can be cancelled.';
  if (!r.accepted && !r.held && !r.refused) {
    return r.no_device ? 'Nothing went out: nobody chosen has notifications on.' : 'Nothing new went out. The Sent tab shows what was sent.';
  }
  return [
    !r.accepted ? 'Nothing went out now.' : r.accepted === 1 ? 'On its way to 1 device.' : `On its way to ${r.accepted} devices.`,
    r.held ? `${r.held} not sent, because of quiet hours. Send again after them to reach these people.` : '',
    r.refused ? `${r.refused} left out: no consent, or the weekly limit was reached.` : '',
    r.no_device ? `${r.no_device} had no device with notifications on.` : '',
  ].filter(Boolean).join(' ');
}

/** What the chosen key file says about itself, before it is sent. Never keeps the key. */
export function keyFileFacts(text: string): { project: string } | { problem: string } {
  let j: any;
  try { j = JSON.parse(text); } catch { return { problem: 'This is not the JSON file Firebase gives.' }; }
  if (j?.type !== 'service_account' || !j.private_key || !j.client_email || !j.project_id) {
    return { problem: 'This is not a service account key. In Firebase open Project settings, Service accounts, Generate new private key.' };
  }
  return { project: String(j.project_id) };
}
