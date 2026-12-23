/**
 * The v2 transport and the ONE response normaliser. `client.ts` plugs these into
 * the legacy axios instance; the route areas use `v2call` for composite rows.
 */
import axios, { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosInstance } from 'axios';
import { V2_API_URL } from './config';
import { moneyToMajorDeep } from './money';
import { accessToken, isSigningOut } from './session';
import { storeKeyNow } from './tenant';
import { noteRefusal } from '../usage';

export const v2http: AxiosInstance = axios.create({ baseURL: V2_API_URL, timeout: 120000 });

/**
 * MENU-ROLE-2 (3 Dec: one admin session made 698 refusals in 92 minutes, the bell and the order lists polling on): a
 * login this store refuses as staff (`identity.staff_required`, `access.forbidden_kind`) stops calling the store. The
 * refusal is confirmed first with the store's own profile (`GET /identity/staff/me` answering 403 with one of those two
 * codes), so a refusal that belongs to one route never stops the panel. Then no store call leaves this page (sign-in
 * and sign-out calls under `/identity/` still do), and `admin:store-refused` tells the page to say so, in fixed plain
 * words, with a Sign out (AccessNotice).
 */
const STAFF_REFUSALS = new Set(['identity.staff_required', 'access.forbidden_kind']);
/** What the notice says: always these plain words, never the server's message (written for developers). */
const STORE_REFUSED = 'This Growcord ID is not on the staff of this store.';
const codeOf = (e: AxiosError | null | undefined): string =>
  String((e?.response?.data as { code?: unknown } | undefined)?.code ?? '');
let refusedHere: string | null = null;
let confirming: Promise<void> | null = null;

/** The refusal sentence once this store has refused the login as staff; `null` while it has not. */
export function storeRefusal(): string | null {
  return refusedHere;
}

v2http.interceptors.request.use((cfg) => {
  if (refusedHere && !String(cfg.url ?? '').includes('/identity/')) throw new AxiosError(refusedHere, AxiosError.ERR_CANCELED, cfg);
  return cfg;
});

v2http.interceptors.response.use(undefined, (error: AxiosError) => {
  // USAGE-1: a refusal on this screen, as its code only (lib/usage.ts); the call's own handling below is unchanged.
  noteRefusal(error.response?.status, codeOf(error));
  if (error.response?.status === 403 && STAFF_REFUSALS.has(codeOf(error)) && !refusedHere && !confirming
    && !String(error.config?.url ?? '').includes('/identity/')) {
    confirming = v2http.get('/api/v2/identity/staff/me').then(() => undefined, (e: AxiosError) => {
      // Only the store's own staff refusal confirms it; any other 403 (a suspended product, say) is not this notice.
      if (e.response?.status !== 403 || !STAFF_REFUSALS.has(codeOf(e))) return;
      refusedHere = STORE_REFUSED;
      window.dispatchEvent(new CustomEvent('admin:store-refused', { detail: { message: refusedHere } }));
    }).finally(() => { confirming = null; });
  }
  return Promise.reject(error);
});

v2http.interceptors.request.use(async (cfg) => {
  // Signing out: no call leaves this page (it would go without a token and answer 401).
  if (isSigningOut()) throw new AxiosError('Signing out', AxiosError.ERR_CANCELED, cfg);
  const headers = AxiosHeaders.from(cfg.headers);
  headers.set('accept', headers.get('accept') || 'application/json');
  const key = storeKeyNow();
  if (key && !headers.has('x-store-key')) headers.set('x-store-key', key);
  const tok = await accessToken();
  if (tok && !headers.has('authorization')) headers.set('authorization', `Bearer ${tok}`);
  cfg.headers = headers;
  return cfg;
});

export interface ListMeta { total?: number; limit?: number; offset?: number; page?: number; pages?: number; count?: number; [k: string]: unknown }

/** An array carrying list metadata as NON-enumerable properties (what the old interceptor did). */
export function asList<T>(items: T[], meta: ListMeta = {}): T[] & ListMeta {
  const arr = items.slice() as T[] & ListMeta;
  const put = (k: string, v: unknown) => {
    if (v !== undefined) Object.defineProperty(arr, k, { value: v, writable: true, enumerable: false, configurable: true });
  };
  for (const [k, v] of Object.entries(meta)) put(k, v);
  if (meta.count === undefined) put('count', items.length);
  return arr;
}

export function isPage(v: unknown): v is { items: unknown[]; total?: number; limit?: number; offset?: number } {
  // A Page always carries its numeric `limit` beside `items` (`Page {items, total | cursor, limit}`). A DETAIL
  // object that merely has `items` and a money `total` (a cart, an invoice) is NOT a page — testing `total`
  // alone turned a cart into its line array (ADMIN-V2-2).
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as { items?: unknown; limit?: unknown };
  return Array.isArray(o.items) && typeof o.limit === 'number';
}

/** The list metadata of a normalised list (survives `asList`). */
export function listMeta(v: unknown): ListMeta {
  const a = v as ListMeta | undefined;
  return { total: a?.total, limit: a?.limit, offset: a?.offset, page: a?.page, pages: a?.pages };
}

/** Map a list's rows, keeping its non-enumerable metadata (`total` …). */
export function mapList<T, U>(list: T[], fn: (row: T) => U): U[] & ListMeta {
  const meta: ListMeta = {};
  for (const k of Object.getOwnPropertyNames(list)) {
    if (k === 'length' || /^\d+$/.test(k)) continue;
    meta[k] = (list as unknown as Record<string, unknown>)[k];
  }
  return asList(list.map(fn), meta);
}

/** Envelope to data; Money to rupees (unless `keepMoney`: the wire's `{minor, currency}`); a Page to array-with-total. */
export function normaliseEnvelope(body: unknown, keepMoney = false): unknown {
  let data: unknown = body;
  if (body && typeof body === 'object' && !Array.isArray(body) && 'success' in (body as object) && 'data' in (body as object)) {
    data = (body as { data: unknown }).data;
  }
  if (!keepMoney) data = moneyToMajorDeep(data);
  if (isPage(data)) {
    const { items, ...meta } = data as { items: unknown[] } & ListMeta;
    return asList(items, meta);
  }
  return data;
}

/**
 * A v2 call answering the NORMALISED data (composite routes, session code). Errors propagate as AxiosError.
 * `keepMoney` keeps every Money as the wire's `{minor, currency}` (a form that writes Money back, in the
 * store's own currency, e.g. the partner terms' minimum payout).
 */
export async function v2call<T = any>(
  method: string,
  path: string,
  opts: {
    params?: Record<string, unknown>; data?: unknown; responseType?: 'json' | 'blob' | 'arraybuffer'; keepMoney?: boolean;
    /** Milliseconds before the call gives up, when a long server task needs more than the default 120 s. */
    timeout?: number;
  } = {},
): Promise<T> {
  const res = await v2http.request({
    method, url: path, params: opts.params, data: opts.data, responseType: opts.responseType || 'json',
    ...(opts.timeout ? { timeout: opts.timeout } : {}),
  });
  if (opts.responseType === 'blob' || opts.responseType === 'arraybuffer') return res.data as T;
  return normaliseEnvelope(res.data, opts.keepMoney === true) as T;
}

/**
 * A ROUTE_MAP row the running backend does not serve (not mounted / not wired): refused LOCALLY with a
 * typed `v2.backend_gap` naming the row, so the screen's own error state shows and nothing is sent to a
 * path that would 404. Each such row is listed in docs/PORT_NOTES/ADMIN-V2-1.md ("backend gaps").
 */
export function backendGap(what: string): never {
  const err = new Error(`${what}. Not served by this backend yet.`) as Error & { code?: string; response?: unknown; isAxiosError?: boolean };
  err.code = 'V2_BACKEND_GAP';
  err.isAxiosError = true;
  err.response = { status: 501, statusText: 'Backend Gap', headers: {}, data: { success: false, code: 'v2.backend_gap', message: err.message } };
  noteRefusal(501, 'v2.backend_gap'); // USAGE-1: the local refusal on this screen (lib/usage.ts)
  throw err;
}

/** The same call, but a refusal answers `fallback` (a best-effort section of a composite reply). */
export async function v2try<T = any>(method: string, path: string, fallback: T, opts: Parameters<typeof v2call>[2] = {}): Promise<T> {
  try {
    return await v2call<T>(method, path, opts);
  } catch {
    return fallback;
  }
}
