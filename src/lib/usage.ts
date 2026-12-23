/**
 * Staff use of the admin (lane USAGE-1, ADMIN-BUILD-1 PLAN section 3.2): which screens are opened, which tasks are
 * done and how long they take, and which calls are refused on which screen, per role. ONE path: the insights ingest
 * (`POST /api/v2/insights/events`) with its four staff kinds. The server takes the role and the store from the
 * sign-in and refuses any other shape (growcord-rs apps/insights/core/src/api/analytics.rs `ingest_staff`).
 *
 * What leaves this page: the screen as its ROUTE PATTERN (`/orders/:id`, never the address), a task name of the
 * closed list below, a refusal code, a task time in ms, and `admin`. Never the person, a record id, search words,
 * the page address, the user agent or the place.
 *
 * Sending never gets in the way of work: a small queue sent when the page is idle and when it is hidden, at most 30
 * events a minute, through plain `fetch` with the page's own sign-in and store key. Not through the v2 client: a
 * refusal here must never end the session, raise the access notice, or be counted as a refusal itself. A 401 or
 * 403 from the ingest stops sending until the next page load; a failed send is dropped, never retried.
 *
 * Who calls it: `components/Layout.tsx` (`useStaffUsage`, screen opened), `lib/v2/http.ts` (`noteRefusal`), and
 * the area lanes' main tasks (`startTask` and `doneTask`, or `markAction` for a one step action).
 */
import { useContext, useEffect, useMemo } from 'react';
import { UNSAFE_RouteContext, matchRoutes, useLocation } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { V2_API_URL, V2_ENABLED } from './v2/config';
import { accessToken, isSigningOut } from './v2/session';
import { storeKeyNow } from './v2/tenant';

/** The app every admin event names. */
const APP = 'admin';
const INGEST = '/api/v2/insights/events';

/**
 * The staff task names: the server's closed list (growcord-rs apps/insights/core/src/domain/catalogue.rs
 * `STAFF_TASKS`). The server refuses any other name; a lane that marks a new task adds it there and here.
 */
export type StaffTask =
  | 'orders.status_change'
  | 'orders.manual_create'
  | 'catalog.product_save'
  | 'ship.label_print'
  | 'ship.pickup_book'
  | 'payments.refund'
  | 'marketing.campaign_send';

type Kind = 'staff_screen_open' | 'staff_action' | 'staff_refused' | 'staff_task_done';
interface StaffEvent {
  action: Kind;
  metadata: { app: string; screen: string; name?: StaffTask; code?: string; ms?: number };
}

const MAX_QUEUE = 40;
const PER_MINUTE = 30;
/** The server's longest task time (one day); a longer task is not sent. */
const MAX_TASK_MS = 24 * 60 * 60 * 1000;
/** A screen counts as opened once the address has stayed on it this long (a redirect is not an opening). */
const SETTLE_MS = 300;
/** The same screen opened again this soon is the same opening (a second render). */
const REPEAT_MS = 1500;
/** The same refusal on the same screen this soon is counted once (a list that polls). */
const REFUSAL_REPEAT_MS = 10_000;
/** Refusals made in the page itself, which are reported whatever their status. */
const LOCAL_REFUSALS = new Set(['v2.backend_gap', 'v2.not_migrated']);

/**
 * The screen in use, as its route pattern; `null` while none is known (before the shell's first screen, on an address
 * with no pattern, and after the shell is left for a full screen page such as the POS). With no screen nothing is
 * sent: a refusal on the POS is never filed under the last screen of the shell.
 */
let screen: string | null = null;
let queue: StaffEvent[] = [];
let stopped = false;
let flushing = false;
let scheduled = false;
let listening = false;
let lastToken: string | undefined;
const sentAt: number[] = [];
let lastOpen = { screen: '', at: 0 };
const lastRefusal = new Map<string, number>();
const started = new Map<StaffTask, number>();

/**
 * Whether `p` is a route pattern the server takes (the same rule as growcord-rs `catalogue::staff_screen_ok`):
 * `/`, or segments that are a parameter (`:id`), a splat (`*`) or a literal of letters, digits, `-` and `_` with
 * fewer than 4 digits. Anything else is not sent.
 */
function isPattern(p: string): boolean {
  if (p === '/') return true;
  if (!p.startsWith('/') || p.length > 160) return false;
  const segs = p.slice(1).split('/');
  return segs.length <= 12 && segs.every((s) =>
    s === '*'
    || /^:[A-Za-z][A-Za-z0-9_]{0,31}$/.test(s)
    || (/^[A-Za-z0-9_-]{1,40}$/.test(s) && (s.match(/[0-9]/g)?.length ?? 0) < 4));
}

/** A refusal code as the server writes it (`access.permission_denied`); else `http.<status>`. */
function codeOf(status: number, code: string | undefined): string {
  const c = String(code ?? '');
  return c.length <= 64 && /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$/.test(c) ? c : `http.${status}`;
}

function enabled(): boolean {
  return V2_ENABLED && !stopped && !isSigningOut() && !!storeKeyNow();
}

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('pagehide', () => leave());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave();
  });
}

function push(e: StaffEvent): void {
  if (!enabled()) return;
  listen();
  queue.push(e);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  schedule();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    void flush();
  };
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 5000 });
  else window.setTimeout(run, 2000);
}

/** The next event inside the minute's budget, or none (over the budget the queue is dropped, never held). */
function nextInBudget(): StaffEvent | undefined {
  const t = Date.now();
  while (sentAt.length && t - sentAt[0] > 60_000) sentAt.shift();
  if (sentAt.length >= PER_MINUTE) {
    queue = [];
    return undefined;
  }
  const e = queue.shift();
  if (e) sentAt.push(t);
  return e;
}

function send(e: StaffEvent, token: string, key: string, leaving: boolean): Promise<Response> {
  return fetch(`${V2_API_URL}${INGEST}`, {
    method: 'POST',
    keepalive: leaving,
    headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-store-key': key },
    body: JSON.stringify(e),
  });
}

async function flush(): Promise<void> {
  if (flushing || !queue.length) return;
  flushing = true;
  try {
    const key = storeKeyNow();
    const token = await accessToken().catch(() => undefined);
    lastToken = token;
    if (!key || !token || !enabled()) {
      queue = [];
      return;
    }
    for (let e = nextInBudget(); e && !stopped; e = nextInBudget()) {
      const res = await send(e, token, key, false).catch(() => null);
      if (!res) continue;
      if (res.status === 401 || res.status === 403) {
        stopped = true;
        queue = [];
      } else if (res.status === 429) {
        queue = [];
      }
    }
  } finally {
    flushing = false;
  }
}

/** The page is being hidden or left: what is queued goes now, with the last sign-in read, and is not waited for. */
function leave(): void {
  const key = storeKeyNow();
  if (!key || !lastToken || !enabled()) return;
  for (let e = nextInBudget(); e; e = nextInBudget()) void send(e, lastToken, key, true).catch(() => undefined);
}

/** The route pattern of `pathname` under `root` (the declared paths joined), when it is one the server takes. */
function patternOf(root: RouteObject | undefined, pathname: string): string | null {
  if (!root) return null;
  const found = matchRoutes([root], pathname);
  if (!found?.length) return null;
  let out = '';
  for (const m of found) {
    const p = m.route.path;
    if (!p) continue;
    out = p.startsWith('/') ? p : `${out.replace(/\/+$/, '')}/${p}`;
  }
  out = out.replace(/\/+$/, '') || '/';
  return isPattern(out) ? out : null;
}

/**
 * The shell's one hook (`Layout.tsx`): each screen opened, as its route pattern. The pattern is the matched route's
 * declared path (React Router's own match of the routes under the shell), so an id in the address is never read.
 */
export function useStaffUsage(): void {
  const { pathname } = useLocation();
  const { matches } = useContext(UNSAFE_RouteContext);
  const root = matches[0]?.route;
  // The route objects are rebuilt whenever the router re-renders; the effect follows the pattern and the address (plain
  // strings), so a re-render on the same screen is never a second opening.
  const pattern = useMemo(() => patternOf(root, pathname), [root, pathname]);
  useEffect(() => {
    screen = pattern;
    if (!pattern) return undefined;
    const timer = window.setTimeout(() => {
      const t = Date.now();
      if (lastOpen.screen === pattern && t - lastOpen.at < REPEAT_MS) return;
      lastOpen = { screen: pattern, at: t };
      push({ action: 'staff_screen_open', metadata: { app: APP, screen: pattern } });
    }, SETTLE_MS);
    // Leaving the screen, or the shell itself (Layout unmounts for /pos, /scan, the builders): no screen is known until
    // the next one is set, so nothing is filed under this one.
    return () => {
      window.clearTimeout(timer);
      screen = null;
    };
  }, [pattern, pathname]);
}

/**
 * A call refused on the current screen (`lib/v2/http.ts`): a 4xx other than 401 (the session's own end), or a
 * refusal the page makes itself (`v2.backend_gap`, `v2.not_migrated`). Only the code and the screen are sent.
 */
export function noteRefusal(status: number | undefined, code: string | undefined): void {
  const s = Number(status ?? 0);
  const local = LOCAL_REFUSALS.has(String(code ?? ''));
  const at = screen;
  if (!at || (!local && (s < 400 || s >= 500 || s === 401))) return;
  const c = codeOf(s, code);
  const k = `${at}|${c}`;
  const t = Date.now();
  if (t - (lastRefusal.get(k) ?? 0) < REFUSAL_REPEAT_MS) return;
  lastRefusal.set(k, t);
  push({ action: 'staff_refused', metadata: { app: APP, screen: at, code: c } });
}

/** A one step action of the closed list done on the current screen (no time); none while no screen is known. */
export function markAction(name: StaffTask): void {
  const at = screen;
  if (!at) return;
  push({ action: 'staff_action', metadata: { app: APP, screen: at, name } });
}

/** A task of the closed list started on the current screen; `doneTask` sends its time. */
export function startTask(name: StaffTask): void {
  started.set(name, performance.now());
}

/**
 * A started task finished: its time from `startTask`, on the current screen. A task never started, or finished while
 * no screen is known, sends nothing.
 */
export function doneTask(name: StaffTask): void {
  const from = started.get(name);
  started.delete(name);
  const at = screen;
  if (from === undefined || !at) return;
  const ms = Math.round(performance.now() - from);
  if (ms < 0 || ms > MAX_TASK_MS) return;
  push({ action: 'staff_task_done', metadata: { app: APP, screen: at, name, ms } });
}
