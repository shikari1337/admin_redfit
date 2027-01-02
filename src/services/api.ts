import axios from 'axios';
import { setStoreTimeZone } from '../utils/date';
import { collectOrderCsv, type ExportOrder } from '../lib/orderExport';
import { UUID_RE } from '../lib/uuid';
// v2: a build with VITE_API_URL runs on the Rust API through src/lib/v2 (one
// switch, every shape change there); without it this file is the Node admin as before.
import { V2_ENABLED, V2_API_URL } from '../lib/v2/config';
import { installV2, v2OnRequest, v2OnError, isV2Response } from '../lib/v2/client';
import { v2http } from '../lib/v2/http';
import { unzipSync } from 'fflate';
import { joinCsvParts } from '../lib/channelDesk';
import type { ChannelCosts, ChannelCostsView } from '../lib/channelCosts';
import { resolveTenant as resolveV2Tenant, storeKeyNow as v2StoreKey } from '../lib/v2/tenant';

// API Configuration
// All requests go to the platform API domain for consistent tenant identification
// The backend identifies tenant from the Host header or x-api-key (store API key)
const API_VERSION = import.meta.env.VITE_API_VERSION || 'v1';
const API_KEY = import.meta.env.VITE_API_KEY;

/** localStorage key for runtime-configured store API key (tenant validation) */
export const TENANT_API_KEY_STORAGE_KEY = 'admin_tenant_api_key';

/** Get the API key to use for tenant/store validation: runtime (localStorage) first, then env */
export function getTenantApiKey(): string | undefined {
  if (V2_ENABLED) return v2StoreKey();
  try {
    const fromStorage = localStorage.getItem(TENANT_API_KEY_STORAGE_KEY);
    if (fromStorage && fromStorage.trim()) return fromStorage.trim();
    // On the CENTRAL console (app.growcord.com) the build-time VITE_API_KEY must
    // NOT apply — it would silently pin every visitor to whichever store was
    // baked into the bundle. Until the user picks a store there is no tenant.
    if (localStorage.getItem(PLATFORM_DOMAIN_KEY) === window.location.hostname.toLowerCase()) return undefined;
  } catch (_) {}
  return API_KEY;
}

/** Set the store API key for tenant validation (e.g. from Settings). Persists in localStorage. */
export function setTenantApiKey(apiKey: string | null): void {
  if (apiKey === null || apiKey === '') {
    localStorage.removeItem(TENANT_API_KEY_STORAGE_KEY);
  } else {
    localStorage.setItem(TENANT_API_KEY_STORAGE_KEY, apiKey.trim());
  }
}

// ─── Domain-based tenant resolution ─────────────────────────────────────────
// ONE deployed admin panel serves every store. On boot we resolve the domain
// the panel is being served on (e.g. admin.ziptronbags.com) against the
// super-admin-configured store domains (admin_domain / domain / subdomain) and
// adopt that store's tenant key — the env VITE_API_KEY is only the fallback
// for localhost/dev or unregistered domains.

const RESOLVED_DOMAIN_KEY = 'admin_tenant_resolved_domain';
/** Store identity resolved from the serving domain (for Login-page branding). */
export const RESOLVED_STORE_KEY = 'admin_tenant_resolved_store';
/** Set to the host when THIS domain is the central console (not a store's admin). */
const PLATFORM_DOMAIN_KEY = 'admin_tenant_platform_domain';

/** True on the central console (app.growcord.com): no store pin, picker shown. */
export function isPlatformDomain(): boolean {
  try { return localStorage.getItem(PLATFORM_DOMAIN_KEY) === window.location.hostname.toLowerCase(); }
  catch { return false; }
}

export interface DomainStore { slug: string; name: string; apiKey: string; }

/**
 * The store THIS domain belongs to, or null when the panel is served from an
 * unregistered domain / localhost (then the env key + store picker apply).
 * When set, login is PINNED to this store: the panel never manages another
 * tenant from this domain.
 */
export function getDomainStore(): DomainStore | null {
  try {
    const raw = localStorage.getItem(RESOLVED_STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Only trust it for the host it was resolved on.
    if (localStorage.getItem(RESOLVED_DOMAIN_KEY) !== window.location.hostname.toLowerCase()) return null;
    return parsed?.apiKey ? parsed as DomainStore : null;
  } catch { return null; }
}

/**
 * Resolve the serving domain → tenant key. Awaited in main.tsx BEFORE the app
 * renders so every subsequent request carries the right x-api-key.
 * Fail-open: any error keeps the existing (localStorage/env) behaviour.
 */
export async function resolveTenantFromDomain(): Promise<void> {
  if (V2_ENABLED) { await resolveV2Tenant(); return; }
  try {
    const host = window.location.hostname.toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1') return;

    // Central console already identified for THIS host → nothing to pin. Leave
    // any session key untouched (clearing it would log the user out on reload).
    if (localStorage.getItem(PLATFORM_DOMAIN_KEY) === host) return;

    // Already resolved for THIS host → re-assert the pinned key offline and skip
    // the round-trip. Re-asserting (rather than just keeping whatever is in
    // localStorage) is what makes the domain authoritative: a key left behind by
    // a store switch or another tab can never be used on a store's own domain.
    const cached = localStorage.getItem(RESOLVED_STORE_KEY);
    if (localStorage.getItem(RESOLVED_DOMAIN_KEY) === host && cached) {
      try {
        const store = JSON.parse(cached);
        if (store?.apiKey) { setTenantApiKey(store.apiKey); return; }
      } catch { /* malformed → re-resolve below */ }
    }

    const res = await axios.get(`${API_URL}/auth/resolve-store`, { params: { domain: host }, timeout: 10000 });
    const store = res.data?.data ?? null;

    if (store?.platform) {
      // Central console: no store pin, no env-key fallback (see getTenantApiKey),
      // store picker + switcher available. An existing session survives.
      localStorage.setItem(PLATFORM_DOMAIN_KEY, host);
      localStorage.removeItem(RESOLVED_DOMAIN_KEY);
      localStorage.removeItem(RESOLVED_STORE_KEY);
      console.log(`🌐 Central admin console: ${host} — sign in to choose your store`);
      return;
    }
    localStorage.removeItem(PLATFORM_DOMAIN_KEY);

    if (store?.apiKey) {
      const prev = localStorage.getItem(TENANT_API_KEY_STORAGE_KEY);
      if (prev && prev !== store.apiKey) {
        // Different store than the previous session on this browser — drop the
        // old session so the user logs into THIS store (loadSession would
        // reject the key mismatch anyway; this just makes it clean).
        sessionStorage.clear();
        localStorage.removeItem('admin_token');
      }
      setTenantApiKey(store.apiKey);
      localStorage.setItem(RESOLVED_DOMAIN_KEY, host);
      localStorage.setItem(RESOLVED_STORE_KEY, JSON.stringify({ slug: store.slug, name: store.name, apiKey: store.apiKey }));
      console.log(`🌐 Tenant resolved from domain: ${host} → ${store.slug}`);
    } else {
      // Domain not registered to any store → fall back to env/localStorage.
      // Clear a stale marker from a previously-resolved different host.
      if (localStorage.getItem(RESOLVED_DOMAIN_KEY) && localStorage.getItem(RESOLVED_DOMAIN_KEY) !== host) {
        localStorage.removeItem(RESOLVED_DOMAIN_KEY);
        localStorage.removeItem(RESOLVED_STORE_KEY);
      }
    }
  } catch {
    // Backend unreachable or endpoint missing — existing behaviour applies.
  }
}

/**
 * localStorage key for a runtime API-server-URL override. It WINS over the
 * build-time VITE_API_SERVER_URL, so a bad/misspelled deploy value can be fixed
 * from the browser WITHOUT a rebuild:
 *   localStorage.setItem('admin_api_server_url','https://api.gc.mw'); location.reload()
 */
export const API_SERVER_URL_STORAGE_KEY = 'admin_api_server_url';

/** Persist (or clear) the runtime API-server-URL override. */
export function setApiServerUrl(url: string | null): void {
  try {
    if (!url || !url.trim()) localStorage.removeItem(API_SERVER_URL_STORAGE_KEY);
    else localStorage.setItem(API_SERVER_URL_STORAGE_KEY, url.trim());
  } catch (_) {}
}

function resolveApiServerUrl(): string {
  if (V2_ENABLED) return V2_API_URL;
  try {
    const override = localStorage.getItem(API_SERVER_URL_STORAGE_KEY);
    if (override && override.trim()) return override.trim();
  } catch (_) {}
  return import.meta.env.VITE_API_SERVER_URL;
}

// Get API base URL: runtime override (localStorage) → build-time env → production default
let rawBaseUrl = resolveApiServerUrl();

// If not set, use production API URL
if (!rawBaseUrl || rawBaseUrl.trim() === '') {
  // Production default (set VITE_API_SERVER_URL to override)
  rawBaseUrl = 'https://api.growcord.in';
} else {
  // Remove trailing /api if it exists (handle cases where user includes it)
  if (rawBaseUrl.endsWith('/api')) {
    rawBaseUrl = rawBaseUrl.slice(0, -4);
  }
  // Remove trailing slashes
  rawBaseUrl = rawBaseUrl.replace(/\/+$/, '');
}

const API_BASE_URL = rawBaseUrl;
const API_URL = `${API_BASE_URL}/api/${API_VERSION}`;

/** A download path the API answers. A root path (`/api/v2/...`) sits on the API host itself, so it is resolved
 *  against the host, never glued onto the `/api/v1` base (that sent staff to `/api/v1/api/v2/...`, which the edge
 *  hands to the old server). A relative path keeps the base. The base is `getApiBase()`, the one definition. */
export const apiDownloadUrl = (path: string): string =>
  new URL(String(path ?? ''), `${getApiBase()}/`).toString();

console.log('🔧 Admin API Configuration:', {
  VITE_API_SERVER_URL: import.meta.env.VITE_API_SERVER_URL,
  VITE_API_KEY: API_KEY ? 'Present (Hidden)' : 'Missing',
  VITE_API_VERSION: import.meta.env.VITE_API_VERSION,
  PROD: import.meta.env.PROD,
  MODE: import.meta.env.MODE,
  API_BASE_URL,
  API_VERSION,
  API_URL,
  currentOrigin: window.location.origin,
  currentHostname: window.location.hostname,
  protocol: window.location.protocol,
  NOTE: 'All requests go to the platform API domain for consistent tenant identification'
});

export const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  // Saving a product that has many variations (a consolidated multi-brand remedy
  // can have 80+) re-processes the whole array against a remote DB, which used to
  // blow the old 30s cap — the row DID save but the client showed a bogus
  // "Network Error", so B2B/field edits looked like they failed. 120s is the
  // safety net; VariationEditPage additionally saves just the one variation.
  timeout: 120000,
});

/**
 * Keys whose VALUES are opaque JSON payloads that either round-trip back to the
 * backend verbatim (product/page editors) or carry their own meaningful key
 * shape. We do NOT descend into these — injecting camelCase aliases inside them
 * would bloat what gets saved and corrupt stored JSONB. The key itself still
 * gets an alias; only its children are left untouched.
 */
const OPAQUE_VALUE_KEYS = new Set([
  'seo', 'page_sections', 'pagesections', 'aplus_content', 'apluscontent',
  'custom_data', 'customdata', 'specifications', 'offers', 'wash_care_instructions',
  'attributes', 'conditions', 'meta', 'metadata', 'config', 'schema_markup',
  'items', 'blocks', 'sections', 'settings', 'shipping_providers', 'store_access',
  'permissions', 'gst', 'status_history', 'timeline', 'b2b_pricing', 'b2bpricing',
  'variation_attributes', 'children', 'size_chart', 'sizechart', 'filters',
  'product_ids', 'category_ids', 'schema', 'value', 'data', 'raw',
]);

const snakeToCamel = (s: string): string => s.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

/**
 * How long a BULK file transfer may take, as opposed to an ordinary API call.
 *
 * The instance default (120s) is sized for JSON round trips. A full-catalogue
 * export is ~31MB over 44k SKUs — measured at 6.8s locally but 10.5s against
 * production before a byte reaches the browser, and then however long the
 * download itself takes on the customer's connection. At 120s a 31MB file
 * needs a sustained ~260KB/s just to avoid a spurious timeout, and the error
 * the user then sees is an axios "timeout exceeded" that names nothing.
 *
 * Every bulk endpoint must pass this; `exportExcel` was the one that did not.
 */
export const BULK_TRANSFER_TIMEOUT_MS = 600000;

/**
 * Read the real error message out of a FAILED BLOB REQUEST.
 *
 * With `responseType: 'blob'` axios hands back the ERROR body as a Blob too, so
 * `err.response.data.message` is always undefined and a caller that reads it
 * sees nothing — which is why "Failed to export inventory." was the only thing
 * the Inventory page could ever say, whatever actually went wrong.
 *
 * Returns the server's own words when the body is JSON, else a reason derived
 * from the transport (a timeout and a 500 are different problems and must not
 * read the same). ONE definition — every blob download shares it.
 */
export async function blobErrorMessage(err: any, fallback: string): Promise<string> {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      const msg = parsed?.message || parsed?.error?.message || parsed?.error;
      if (msg) return String(msg);
    } catch { /* not JSON — fall through to the transport reason */ }
  }
  if (err?.code === 'ECONNABORTED') {
    return `${fallback} The request timed out before the file finished downloading.`;
  }
  const status = err?.response?.status;
  if (status) return `${fallback} The server responded ${status}.`;
  if (err?.message) return `${fallback} ${err.message}`;
  return fallback;
}

/**
 * Normalize PostgreSQL responses for the MongoDB-era admin:
 *  1. add `_id` alias for `id`
 *  2. add camelCase aliases for every snake_case key (non-destructive — originals
 *     are kept, so both `is_active` and `isActive` read correctly)
 * Opaque JSON values (see above) are passed through untouched so editors that
 * save the object back don't persist alias junk into JSONB columns.
 */
const normalizeIds = (data: any): any => {
  if (Array.isArray(data)) return data.map(normalizeIds);
  if (data && typeof data === 'object'
      && !(data instanceof Date) && !(data instanceof Blob)
      && !(typeof File !== 'undefined' && data instanceof File)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) {
      out[k] = OPAQUE_VALUE_KEYS.has(k.toLowerCase()) ? v : normalizeIds(v);
    }
    // camelCase aliases (added after, so they point at normalized values)
    for (const k of Object.keys(data)) {
      if (!k.includes('_') || k.startsWith('_')) continue;
      const camel = snakeToCamel(k);
      if (camel !== k && out[camel] === undefined) out[camel] = out[k];
    }
    if (out.id !== undefined && out._id === undefined) out._id = out.id;
    return out;
  }
  return data;
};

/**
 * Normalize API response to ensure consistent format
 * Backend returns: { success: true, data: ... }
 * This function extracts the data field if present, otherwise returns the full response
 */
const normalizeResponse = (response: any): any => {
  if (!response || typeof response !== 'object') {
    return response;
  }

  // If response has success and data fields, extract data
  if (response.success !== undefined && response.data !== undefined) {
    const extracted = normalizeIds(response.data);
    // Preserve pagination metadata (total, count) as non-enumerable properties
    // so Array.isArray() stays true and existing callers are unaffected.
    if (Array.isArray(extracted)) {
      if (response.total !== undefined) {
        Object.defineProperty(extracted, 'total', { value: response.total, writable: true, enumerable: false, configurable: true });
      }
      if (response.count !== undefined) {
        Object.defineProperty(extracted, 'count', { value: response.count, writable: true, enumerable: false, configurable: true });
      }
      // Preserve sibling metadata (e.g. b2b applications' status `counts`) that
      // would otherwise be dropped when the envelope is unwrapped to its array.
      if (response.counts !== undefined) {
        Object.defineProperty(extracted, 'counts', { value: response.counts, writable: true, enumerable: false, configurable: true });
      }
      // Sales channels + this user's channel scope ride the orders-list envelope
      // (migration 162) so the page draws its picker without a second call. They
      // are ADDED HERE ON PURPOSE: anything not named in this list is dropped
      // when the envelope is unwrapped, silently — the picker would simply never
      // appear and nothing would say why.
      // `site_url` rides the inventory list: the store's own website, so a row
      // can open its product on the real site (the admin is one build serving
      // every store, so the address cannot be a build-time constant).
      for (const key of ['channels', 'channelAccess', 'site_url'] as const) {
        if ((response as any)[key] !== undefined) {
          Object.defineProperty(extracted, key, {
            value: (response as any)[key], writable: true, enumerable: false, configurable: true,
          });
        }
      }
    }
    return extracted;
  }

  // If response.data exists and has success/data structure, extract nested data
  if (response.data && typeof response.data === 'object' && response.data.success !== undefined && response.data.data !== undefined) {
    return normalizeIds(response.data.data);
  }

  // Return as-is if no standard structure found
  return normalizeIds(response);
};

// Add auth token, tenant API key, and security headers to every request
api.interceptors.request.use((config) => {
  if (V2_ENABLED) return v2OnRequest(config);
  const token = localStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  // Store/tenant validation: send API key when available (env or Settings).
  // Skip if the request explicitly set x-api-key (even to empty string) — this
  // lets admin-login and similar central-DB calls opt out of tenant resolution.
  const tenantApiKey = getTenantApiKey();
  if (tenantApiKey && config.headers['x-api-key'] === undefined) {
    config.headers['x-api-key'] = tenantApiKey;
  }


  // Security: validate stored storeApiKey hasn't drifted from session
  // (If someone manually edited localStorage to another store's key, force logout)
  try {
    const sessionRaw = sessionStorage.getItem('admin_session_v2');
    if (sessionRaw && token) {
      const session = JSON.parse(sessionRaw);
      const lsKey = localStorage.getItem('admin_tenant_api_key');
      if (lsKey && session.storeApiKey && lsKey !== session.storeApiKey) {
        // Store key tampering detected — abort and force re-login
        console.warn('⚠️ Store API key mismatch detected — possible cross-store access attempt. Forcing logout.');
        localStorage.removeItem('admin_token');
        sessionStorage.removeItem('admin_session_v2');
        window.location.href = '/login';
        return Promise.reject(new Error('Store mismatch: re-authentication required'));
      }
    }
  } catch { /* non-critical */ }

  console.log('📤 Request:', {
    method: config.method?.toUpperCase(),
    url: config.url,
    hasToken: !!token,
    storeKey: tenantApiKey ? 'present' : 'missing',
  });
  return config;
});

// Handle auth errors and normalize responses
api.interceptors.response.use(
  (response) => {
    if (isV2Response(response)) {
      // Already normalised by src/lib/v2 (envelope, Page, Money, aliases).
      if ((response.config?.url || '').includes('/settings')) {
        const tz = (response.data as any)?.timezone;
        if (tz) setStoreTimeZone(tz);
      }
      return response;
    }
    // Skip normalization for blob/arraybuffer responses (PDF downloads etc.)
    const responseType = response.config?.responseType;
    if (responseType === 'blob' || responseType === 'arraybuffer') {
      console.log('📥 Response (binary):', {
        status: response.status,
        url: response.config.url,
        type: responseType,
        size: response.data?.size || response.data?.byteLength || 'unknown',
      });
      return response;
    }

    // Normalize response data to ensure consistent format
    if (response.data) {
      // Debug: log raw data before normalization for shipments endpoint
      const url = response.config?.url || '';
      // Adopt the store's civil timezone the moment any /settings payload goes
      // past, so every date the panel renders agrees with the day boundaries
      // the server just computed (utils/date.ts). Done here rather than in each
      // page because no single page is guaranteed to load, and a panel that
      // renders dates in the VIEWER's zone silently disagrees with its own
      // analytics totals.
      if (url.includes('/settings')) {
        const tz = (response.data as any)?.data?.timezone ?? (response.data as any)?.timezone;
        if (tz) setStoreTimeZone(tz);
      }
      if (url.includes('/shipments') && !url.includes('pending-orders')) {
        console.log('📥 [SHIPMENTS DEBUG] Raw response.data BEFORE normalization:', JSON.stringify(response.data).substring(0, 2000));
      }
      response.data = normalizeResponse(response.data);
      if (url.includes('/shipments') && !url.includes('pending-orders')) {
        console.log('📥 [SHIPMENTS DEBUG] response.data AFTER normalization:', JSON.stringify(response.data).substring(0, 2000));
        // Log first shipment details if present
        const shipments = response.data?.shipments || response.data;
        if (Array.isArray(shipments) && shipments.length > 0) {
          console.log('📥 [SHIPMENTS DEBUG] First shipment object keys:', Object.keys(shipments[0]));
          console.log('📥 [SHIPMENTS DEBUG] First shipment:', JSON.stringify(shipments[0]).substring(0, 1000));
        }
      }
    }
    console.log('📥 Response:', {
      status: response.status,
      url: response.config.url,
    });
    return response;
  },
  (error) => {
    if (V2_ENABLED) return v2OnError(error);
    // Network errors (no response from server)
    if (!error.response) {
      const fullURL = error.config?.baseURL + error.config?.url;

      console.error('❌ Network Error (No Response):', {
        message: error.message,
        code: error.code,
        url: error.config?.url,
        baseURL: error.config?.baseURL,
        fullURL: fullURL,
        timeout: error.config?.timeout,
        method: error.config?.method?.toUpperCase()
      });

      // Provide specific error messages
      if (error.code === 'ERR_NETWORK' || error.code === 'ECONNREFUSED' || error.message?.includes('Connection refused')) {
        // No alert(): a single flaky request must not throw a blocking modal in
        // the operator's face — it interrupts whatever they were doing and says
        // nothing they can act on. Callers surface their own inline error state.
        console.error(
          `❌ Cannot reach the API at ${error.config?.baseURL} — check the backend is running and NEXT/VITE API URL is correct.`
        );
      } else if (error.code === 'ETIMEDOUT') {
        console.error('❌ Connection timeout - Server did not respond in time');
      } else if (error.code === 'ENOTFOUND') {
        console.error('❌ DNS lookup failed - Hostname not found:', error.config?.baseURL);
      }
    } else {
      /**
       * Access refusals carry an actionable payload the UI must not swallow.
       * The backend returns { error: { code, message, moduleKey, upgrade } } for
       * module/plan gating and { code: 'PERMISSION_DENIED', message } for RBAC.
       * Without this the user just saw a page that silently failed to save.
       * `AccessNotice` listens for this event and renders the explanation.
       */
      let isExpectedAccessRefusal = false;
      if (error.response?.status === 403) {
        const d: any = error.response?.data ?? {};
        const code = d?.error?.code ?? d?.code;
        if (['MODULE_DISABLED', 'MODULE_NOT_IN_PLAN', 'MODULE_VIEW_ONLY', 'PERMISSION_DENIED'].includes(code)) {
          isExpectedAccessRefusal = true;
          window.dispatchEvent(new CustomEvent('admin:access-denied', {
            detail: {
              code,
              message: d?.error?.message ?? d?.message,
              moduleLabel: d?.error?.moduleLabel,
              upgrade: d?.error?.upgrade === true,
            },
          }));
        }
      }

      // HTTP errors (server responded with error status)
      const errorData = error.response?.data;

      /**
       * A module/permission refusal is the system WORKING, not a fault: the
       * store simply doesn't have that module. It's already reported in-UI by
       * `AccessNotice`, so logging it as ❌ only trained everyone to ignore a
       * console full of red. Keep it at debug level; log real failures loudly.
       */
      if (isExpectedAccessRefusal) {
        console.debug('🔒 Access refused (expected):', {
          url: error.config?.url,
          code: errorData?.error?.code ?? errorData?.code,
          message: errorData?.error?.message ?? errorData?.message,
        });
      } else {
        console.error('❌ Response Error:', {
          status: error.response?.status,
          statusText: error.response?.statusText,
          url: error.config?.url,
          baseURL: error.config?.baseURL,
          fullURL: error.config?.baseURL + error.config?.url,
          data: errorData,
          errorCode: errorData?.code,
          errorMessage: errorData?.message,
          message: error.message,
          authorizationHeader: error.config?.headers?.Authorization ? 'Present' : 'Missing'
        });

        // Log full error data for 401 errors to help debug
        if (error.response?.status === 401) {
          console.error('❌ 401 Full Error Details:', JSON.stringify(errorData, null, 2));
        }
      }
    }

    if (error.response?.status === 401) {
      console.log('🔒 Unauthorized response received');

      // Check if this is a session-related error
      const errorData = error.response?.data;
      const errorCode = errorData?.code;
      const errorMessage = errorData?.message || '';
      const requiresLogin = errorData?.requiresLogin !== false; // Default to true if not specified

      console.log('🔒 401 Error details:', {
        code: errorCode,
        message: errorMessage,
        requiresLogin,
        url: error.config?.url,
        data: errorData
      });

      // Session-specific error codes from backend that definitely require re-login
      const sessionErrorCodes = [
        'SESSION_EXPIRED',
        'SESSION_INVALID',
        'SESSION_MISMATCH',
        'TOKEN_EXPIRED',
        'TOKEN_INVALID',
        'AUTH_ERROR',
        'AUTH_REQUIRED',
        'NO_TOKEN',
        'USER_NOT_FOUND',
        'ACCOUNT_DISABLED',
      ];

      // Auth endpoint paths — 401 from these always means the session is dead
      const isAuthPath = (error.config?.url || '').includes('/auth/me') ||
        (error.config?.url || '').includes('/auth/profile') ||
        (error.config?.url || '').includes('/auth/login');

      // Use explicit error CODE (not message text) to decide on logout.
      // Message-text matching caused false positives: e.g. a DB error about
      // "column session_id does not exist" contained the word "session" and
      // triggered a spurious logout. Only fall back to text-match for auth paths.
      const isSessionError =
        sessionErrorCodes.includes(errorCode) ||
        isAuthPath ||
        (requiresLogin === true && sessionErrorCodes.includes(errorCode));

      if (isSessionError) {
        console.log('🔒 Session/token error detected, clearing session and redirecting to login');
        localStorage.removeItem('admin_token');
        sessionStorage.removeItem('admin_session_v2'); // clear new secure session
        // Use setTimeout to avoid navigation during render
        setTimeout(() => {
          window.location.href = '/login';
        }, 100);
      } else {
        // Generic 401 - might be permission issue, don't clear token
        // Let the component handle the error
        console.warn('🔒 401 error (likely permission issue, not session):', {
          code: errorCode,
          message: errorMessage,
          url: error.config?.url
        });
        // Don't clear token or redirect - let the app handle it
      }
    }
    return Promise.reject(error);
  }
);

// v2: route every call through src/lib/v2 (the legacy base becomes the v2 origin).
if (V2_ENABLED) installV2(api, normalizeIds);

// Auth API
export const authAPI = {
  login: async (email: string, password: string) => {
    const fullUrl = `${API_URL}/auth/login`;
    console.log('📤 API Request:', {
      method: 'POST',
      url: fullUrl,
      baseURL: API_URL,
      endpoint: '/auth/login',
      data: { email, password: '***' }
    });

    try {
      const response = await api.post('/auth/login', { email, password });
      console.log('📥 API Response:', {
        status: response.status,
        statusText: response.statusText,
        data: response.data,
        headers: response.headers
      });
      return response.data;
    } catch (error: any) {
      // Network error (no response)
      if (!error.response) {
        console.error('❌ Network Error - Server not reachable:', {
          message: error.message,
          code: error.code,
          fullURL: fullUrl,
          baseURL: API_URL,
          suggestion: 'Check if backend server is running and accessible'
        });
      } else {
        // HTTP error (server responded)
        console.error('❌ API Error:', {
          status: error.response?.status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          message: error.message,
          config: {
            url: error.config?.url,
            method: error.config?.method,
            baseURL: error.config?.baseURL,
            fullURL: fullUrl,
            headers: error.config?.headers
          }
        });
      }
      throw error;
    }
  },
  /**
   * Central-platform login — no x-api-key sent.
   * Returns { user, token, stores[] } from the main DB.
   * Use when the admin panel is shared across all stores.
   */
  adminLogin: async (email: string, password: string) => {
    // Make a raw axios call WITHOUT the x-api-key interceptor influencing tenant resolution.
    // We explicitly omit the header so the backend uses the main/platform DB.
    const response = await api.post(
      '/auth/admin-login',
      { email, password },
      { headers: { 'x-api-key': '' } },   // empty string overrides the interceptor default
    );
    return response.data;
  },
  logout: async () => {
    try {
      const response = await api.post('/auth/logout');
      return response.data;
    } catch (error: any) {
      // Even if logout fails on server, clear local token
      console.warn('Logout request failed, clearing local token anyway:', error);
      // Don't throw error - we still want to clear local storage
      return { success: true, message: 'Logged out locally' };
    }
  },
  logoutAll: async () => {
    try {
      const response = await api.post('/auth/logout-all');
      return response.data;
    } catch (error: any) {
      console.warn('Logout all request failed, clearing local token anyway:', error);
      return { success: true, message: 'Logged out locally' };
    }
  },
  getSessions: async () => {
    const response = await api.get('/auth/sessions');
    return response.data;
  },
  deleteSession: async (sessionId: string) => {
    const response = await api.delete(`/auth/sessions/${sessionId}`);
    return response.data;
  },
  me: async () => {
    const response = await api.get('/auth/me');
    return response.data;
  },
};

// Leads API (CRM module - requires leads_manager permission)
export const leadsAPI = {
  getAll: async (params?: { page?: number; limit?: number; offset?: number; status?: string; source?: string; sort?: string; assigned_to?: string }) => {
    const response = await api.get('/leads', { params });
    const data = response.data;
    if (Array.isArray(data)) return data;
    if (data?.data) return data.data;
    return [];
  },
  getStats: async () => {
    const response = await api.get('/leads/stats');
    return response.data?.data ?? response.data ?? null;
  },
  /** Who can handle a lead: the store's active staff (v2 `GET /crm/staff`, the CRM owner picker). */
  staff: async (): Promise<Array<{ id: string; name: string | null; role: string | null }>> => {
    const response = await api.get('/crm/staff');
    const data = response.data;
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.data) ? data.data : [];
  },
  /** Open leads whose follow-up date has come, oldest first (v2 `GET /crm/leads/follow-ups`). */
  getFollowUps: async () => {
    const response = await api.get('/leads/follow-up');
    const data = response.data;
    if (Array.isArray(data)) return data;
    return Array.isArray(data?.data) ? data.data : [];
  },
  getById: async (id: string) => {
    const response = await api.get(`/leads/${id}`);
    return response.data?.data ?? response.data;
  },
  create: async (data: Record<string, unknown>) => {
    const response = await api.post('/leads', data);
    return response.data?.data ?? response.data;
  },
  update: async (id: string, updates: Record<string, unknown>) => {
    const response = await api.put(`/leads/${id}`, updates);
    return response.data?.data ?? response.data;
  },
  /** `customer_id` is optional on v2: a lead can be marked won before it has a customer record. */
  convert: async (id: string, customer_id?: string) => {
    const response = await api.post(`/leads/${id}/convert`, customer_id ? { customer_id } : {});
    return response.data?.data ?? response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/leads/${id}`);
    return response.data;
  },
};

// Staff API (Admin only - manage staff permissions)
export const staffAPI = {
  list: async () => {
    // The whole team on one page (the server's default page is 50; 200 is its most).
    const response = await api.get('/staff', { params: { limit: 200 } });
    return response.data?.data ?? response.data ?? [];
  },
  /**
   * The grantable permission catalogue + each role's baseline, straight from
   * the backend's RBAC grammar — so the picker can never drift from what the
   * API enforces.
   */
  getPermissionCatalog: async () => {
    const response = await api.get('/staff/permissions');
    return response.data?.data ?? response.data;
  },
  /**
   * STAFF-SETUP-1: the screen sends only the fields that changed. `email` is an owner's change only (403
   * `identity.owner_only` otherwise); `""` clears `phone_number`; `dial_code` is never cleared (a blank one is refused),
   * so it is sent only with a number; empty `channel_access` = every channel.
   */
  update: async (id: string, data: {
    permissions?: string[]; isActive?: boolean; name?: string; role?: string;
    email?: string; phone_number?: string; dial_code?: string; channel_access?: string[];
  }) => {
    const response = await api.put(`/staff/${id}`, data);
    return response.data?.data ?? response.data;
  },
  /**
   * `password` is the person's FIRST Growcord ID password, used only when the e-mail has none yet. The phone, sales
   * channels and warehouse area are optional (STAFF-SETUP-1 contract 5); an empty list means everywhere.
   */
  create: async (data: {
    email: string; password?: string; name: string; role?: string; permissions?: string[];
    phone_number?: string; dial_code?: string; channel_access?: string[];
    warehouse_access?: string[]; warehouse_node_access?: string[];
  }) => {
    const response = await api.post('/staff', data);
    return response.data?.data ?? response.data;
  },
  /** The sales channels a member can be limited to (`{channels: [{code, label, description, tone, sellable}]}`). */
  channels: async (): Promise<Array<{ code: string; label: string; description?: string; tone?: string; sellable?: boolean }>> => {
    const response = await api.get('/staff/channels');
    const d = response.data?.data ?? response.data;
    return Array.isArray(d?.channels) ? d.channels : Array.isArray(d) ? d : [];
  },
  /**
   * STAFF-SETUP-1 contract 3: which password help this member can have, before the dialog offers it.
   * `{link: {allowed, reason}, set: {allowed, reason}}`; `reason` is words for the viewer when not allowed.
   */
  passwordOptions: async (id: string): Promise<{
    link: { allowed: boolean; reason: string | null };
    set: { allowed: boolean; reason: string | null };
  }> => {
    const response = await api.get(`/staff/${id}/password`);
    return response.data?.data ?? response.data;
  },
  /**
   * STAFF-SETUP-1 contract 4 (DEC-132): an account owner sets a new password for a member whose sign-in is this
   * organisation's own mailbox. The password is sent once and never kept, logged or returned; their sessions end.
   * Answers `{set, sessions_ended, told, detail}`.
   */
  setPassword: async (id: string, password: string): Promise<{ set: boolean; sessions_ended: number; told: boolean; detail: string }> => {
    const response = await api.post(`/staff/${id}/password`, { password });
    return response.data?.data ?? response.data;
  },
  /** v2: deactivates the account (never a delete; the sales and activity records key on it). */
  delete: async (id: string) => {
    await api.delete(`/staff/${id}`);
  },
  /** Growcord ID sign-in for an existing account that has none (never a password; DEC-061). */
  link: async (id: string) => {
    const response = await api.post(`/staff/${id}/link`, {});
    return response.data?.data ?? response.data;
  },
  /**
   * USERS-1 D1: e-mails the staff member a one-time reset link to their Growcord ID e-mail (staff.manage;
   * never your own account; an owner's only by an owner). Answers `{sent, to (masked), detail}`. Beside it, only
   * `setPassword` above, under the narrow rule of DEC-132 that the server checks (DEC-109 narrowed).
   */
  sendPasswordReset: async (id: string): Promise<{ sent: boolean; to: string | null; detail: string }> => {
    const response = await api.post(`/staff/${id}/password-reset`, {});
    return response.data?.data ?? response.data;
  },
  /**
   * WHICH FACILITY, and which part of it (migration 217 — the second and third
   * axes beside `permissions`). The options come from the WMS, not from Staff,
   * because they ARE the warehouse's own tree; an EMPTY list means everywhere.
   */
  warehouseAreas: async (): Promise<{
    facilities: Array<{ id: string; name: string; code: string }>;
    nodes: Array<{ id: string; code: string; warehouse_id: string; parent_id: string | null; kind: string; depth: number }>;
  }> => {
    const response = await api.get('/wms/team/areas');
    return response.data?.data ?? response.data;
  },
  setWarehouseAccess: async (id: string, data: { warehouse_access?: string[]; warehouse_node_access?: string[] }) => {
    const response = await api.put(`/staff/${id}/warehouse-access`, data);
    return response.data?.data ?? response.data;
  },
};

// AI API (Page Editor module - requires page_editor permission)
export const aiAPI = {
  generateImage: async (prompt: string, context?: Record<string, unknown>) => {
    const response = await api.post('/ai/generate-image', { prompt, context });
    const data = response.data;
    if (data?.success && data.url) return data.url;
    return data?.url;
  },
};

// Products API
export const productsAPI = {
  getAll: async (params?: { active?: boolean; search?: string; category?: string; categorySlug?: string; attributes?: string | object; page?: number; limit?: number }) => {
    // Handle attributes parameter - if it's an object, stringify it
    const queryParams: any = { ...params };
    if (queryParams.attributes && typeof queryParams.attributes === 'object') {
      queryParams.attributes = JSON.stringify(queryParams.attributes);
    }
    // Backend uses skip-based pagination (not page-based).
    // Convert page → skip so that navigating pages actually works.
    if (queryParams.page !== undefined) {
      const pageNum = parseInt(queryParams.page, 10) || 1;
      const limitNum = parseInt(queryParams.limit, 10) || 20;
      queryParams.skip = (pageNum - 1) * limitNum;
      delete queryParams.page;
    }
    const response = await api.get('/products', { params: queryParams });
    // Backend returns: { success: true, data: products[], count: number }
    // count = number of items on this page (not total). Return as-is.
    return response.data;
  },
  getById: async (id: string) => {
    // Backend route: GET /api/v1/products/:id
    const response = await api.get(`/products/${id}`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  /**
   * SKU-level search — one row per VARIATION (the sellable pack), through the
   * shared variation listing (`?expand=variations`), so it resolves exactly what
   * the storefront catalogue does: brand, potency, size, half-words and the
   * store's own SKU, with the exact-SKU match ranked first.
   *
   * Use this wherever an order LINE is being built. `searchAPI.query('product')`
   * resolves the parent product, which for a homeopathy remedy is a family of up
   * to 50+ packs — a line bound to it carries the short family name and the
   * generated `P-…` placeholder SKU instead of what the store stocks and ships.
   *
   * Rows carry `product_id` + `variation_id`, the FULL pack name, the real SKU,
   * prices and stock — everything an order line needs, in one call.
   */
  searchVariations: async (q: string, limit = 10) => {
    if (!q || q.trim().length < 3) return [];
    const response = await api.get('/products', {
      params: { expand: 'variations', group: 'none', search: q.trim(), limit },
    });
    // The interceptor unwraps {success,data} → response.data IS the array.
    const d: any = response.data;
    const rows = Array.isArray(d) ? d : (d?.data ?? []);
    return Array.isArray(rows) ? rows : [];
  },
  getBySlug: async (slug: string) => {
    // Backend route: GET /api/v1/products/slug/:slug
    const response = await api.get(`/products/slug/${slug}`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  create: async (data: any) => {
    const response = await api.post('/products', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/products/${id}`, data);
    return response.data;
  },
  // Update ONE variation without re-sending (and re-processing/deleting) the whole
  // variations array — the product-level PUT deletes any variation not in the body,
  // so editing one variant otherwise means posting all 80+, which timed out.
  updateVariation: async (productId: string, variationId: string, data: any) => {
    const response = await api.put(`/products/${productId}/variations/${variationId}`, data);
    return response.data?.data ?? response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/products/${id}`);
    return response.data;
  },
  duplicate: async (id: string) => {
    // Backend route: GET /api/v1/products/:id/duplicate
    // Get prefilled data for duplication (doesn't create product)
    const response = await api.get(`/products/${id}/duplicate`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  /**
   * POST /api/v1/products/:id/duplicate — CREATES an inactive standalone copy
   * (columns + categories + tags + attribute links + product-level B2B slabs,
   * NO variation rows). Optional body: { name?, sku?, joinGroupId?,
   * attributeValue? } — with joinGroupId the copy is inserted into that
   * variant group with the given attributeValue. Returns the created product
   * (interceptor already unwrapped {success,data}).
   */
  duplicateAsVariant: async (id: string, body?: { name?: string; sku?: string; joinGroupId?: string; attributeValue?: string }) => {
    const response = await api.post(`/products/${id}/duplicate`, body || {});
    const d = response.data;
    return d?.data && d?.success ? d.data : (d?.data ?? d);
  },
  generateContent: async (id: string, sectionId: string, prompt?: string) => {
    // Backend route: POST /api/v1/products/:id/generate-content
    // Body: { sectionId: string, prompt?: string }
    const response = await api.post(`/products/${id}/generate-content`, {
      sectionId,
      ...(prompt && { prompt }),
    });
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  generateField: async (
    id: string,
    sectionId: string,
    fieldType: 'text' | 'image',
    fieldPath: string,
    options?: {
      contextProductId?: string;
      contextSectionId?: string;
      customPrompt?: string;
    }
  ) => {
    const response = await api.post(`/products/${id}/generate-field`, {
      sectionId,
      fieldType,
      fieldPath,
      ...options,
    });
    return response.data;
  },
  getAllSkus: async (): Promise<Array<{ _id: string; sku: string }>> => {
    const response = await api.get('/products/skus');
    const data = response.data;
    const list = data?.data || data || [];
    return (Array.isArray(list) ? list : []).map((p: any) => ({
      _id: String(p._id || p.id || ''),
      sku: String(p.sku || ''),
    })).filter(p => p._id && p.sku);
  },
  exportAll: async (): Promise<void> => {
    // Use native fetch + ReadableStream so the browser pipes the response
    // directly to disk without ever holding the full CSV in JS heap.
    const token = localStorage.getItem('admin_token');
    const tenantApiKey = getTenantApiKey();
    const url = `${API_URL}/products/export`;

    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (tenantApiKey) headers['x-api-key'] = tenantApiKey;

    const resp = await fetch(url, { headers });
    if (!resp.ok) throw new Error(`Export failed: ${resp.status} ${resp.statusText}`);

    // Stream the response body into a Blob without reading it all at once in JS
    const reader = resp.body!.getReader();
    const chunks: ArrayBuffer[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer);
    }

    const blob = new Blob(chunks, { type: 'text/csv;charset=utf-8;' });
    const date = new Date().toISOString().split('T')[0];
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = `products-all-${date}.csv`;
    a.click();
    URL.revokeObjectURL(objUrl);
  },

  // ── Multi-sheet linked workbook (Products/Variations/A+/Specs/Brands/…) ──
  // `entity` chooses the file: 'catalog' = Products + Variations (+A+/Content Boxes)
  // as ONE file; 'brands' | 'categories' | 'attributes' | 'tags' | 'specgroups'
  // each export their own schema separately; 'all' = one combined workbook.
  downloadWorkbook: async (
    kind: 'export' | 'template' = 'export',
    entity: 'all' | 'catalog' | 'brands' | 'categories' | 'attributes' | 'tags' | 'specgroups' = 'all'
  ): Promise<void> => {
    const path = kind === 'template'
      ? '/products/workbook/template'
      : `/products/workbook/export?entity=${encodeURIComponent(entity)}`;
    const response = await api.get(path, { responseType: 'blob', timeout: BULK_TRANSFER_TIMEOUT_MS });
    const blob = new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const date = new Date().toISOString().split('T')[0];
    const stem: Record<string, string> = {
      all: 'catalog', catalog: 'products-and-variations', brands: 'brands',
      categories: 'categories', attributes: 'attributes', tags: 'tags', specgroups: 'spec-groups',
    };
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = kind === 'template' ? 'catalog-import-template.xlsx' : `${stem[entity] ?? 'catalog'}-${date}.xlsx`;
    a.click();
    URL.revokeObjectURL(objUrl);
  },
  /** True when a queued export was refused because this store has no download queue (not switched on, or its
   *  module is off): the caller downloads the same workbook directly with `downloadWorkbook('export', entity)`. */
  isExportQueueOff: (e: any): boolean => {
    const code = String(e?.response?.data?.code ?? e?.code ?? '');
    return code === 'V2_BACKEND_GAP' || code.endsWith('port_not_wired') || code.startsWith('access.module_');
  },
  /** Queue a private, retained product workbook instead of holding an export request open. */
  requestWorkbookExport: async (
    entity: 'all' | 'catalog' | 'brands' | 'categories' | 'attributes' | 'tags' | 'specgroups' = 'catalog',
  ): Promise<DataJob> => {
    const response = await api.post('/products/workbook/exports', { entity });
    return response.data?.data ?? response.data;
  },
  getWorkbookExport: async (id: string): Promise<DataJob> => {
    const response = await api.get(`/products/workbook/exports/${id}`);
    return response.data?.data ?? response.data;
  },
  /** An authorised, unique browser-download link which expires with the file (seven days). */
  shareWorkbookExport: async (id: string): Promise<{ url: string; fileName: string | null; expiresAt: string }> => {
    const response = await api.post(`/products/workbook/exports/${id}/share-link`);
    const data = response.data?.data ?? response.data;
    return { url: apiDownloadUrl(data.path), fileName: data.file_name ?? null, expiresAt: data.expires_at };
  },
  previewWorkbook: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post('/products/workbook/preview', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data?.data ?? response.data;
  },
  /** LAUNCH-0 L5: what a seller's own listing file (an Amazon report or any sheet) will become; nothing is written. */
  previewListing: async (file: File, source?: string, activate = false) => {
    const form = new FormData();
    form.append('file', file);
    const qs = new URLSearchParams();
    if (source) qs.set('source', source);
    if (activate) qs.set('activate', 'true');
    const q = qs.toString();
    const response = await api.post(`/products/listing-import/preview${q ? `?${q}` : ''}`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    const body = response.data?.data ?? response.data;
    return body?.report ?? body;
  },
  /** LAUNCH-0 L5: the listing file written through the bulk sheet's writer (all or nothing, or partial). */
  importListing: async (file: File, options: { source?: string; partial?: boolean; activate?: boolean } = {}) => {
    const form = new FormData();
    form.append('file', file);
    const qs = new URLSearchParams();
    if (options.source) qs.set('source', options.source);
    if (options.partial) qs.set('mode', 'partial');
    if (options.activate) qs.set('activate', 'true');
    const q = qs.toString();
    const response = await api.post(`/products/listing-import${q ? `?${q}` : ''}`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300000,
    });
    const body = response.data?.data ?? response.data;
    return body?.report ?? body;
  },
  importWorkbook: async (
    file: File,
    options?: { mapping?: Record<string, any>; mode?: 'upsert' | 'create_only'; dryRun?: boolean }
  ) => {
    const form = new FormData();
    form.append('file', file);
    if (options) form.append('options', JSON.stringify(options));
    const response = await api.post('/products/workbook/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 180000, // large catalogs can take a while
    });
    const body = response.data?.data ?? response.data;
    // The v2 API wraps the per-sheet report: `{ dry_run, message, report: { dryRun, sheets, totalErrors } }`.
    return body?.report && !body.sheets ? { ...body.report, message: body.message } : body;
  },
};

/** LAUNCH-0 L8: ready to take orders (the launch checklist) and the seller's live mark. */
export const launchChecklistAPI = {
  get: async () => {
    const response = await api.get('/launch-checklist');
    return response.data?.data ?? response.data;
  },
  markLive: async () => {
    const response = await api.post('/launch-checklist/live', {});
    return response.data?.data ?? response.data;
  },
};

/**
 * The API's base URL, absolute, with no trailing slash — one definition
 * (WS-L L.23).
 *
 * `api.defaults.baseURL` already carries `/api/v{N}`, and in development it is
 * a RELATIVE path that the Vite proxy rewrites, so anything a human is meant to
 * copy (a webhook URL to paste into Razorpay or Shiprocket) has to be made
 * absolute against the current origin first. Two Settings pages worked that out
 * for themselves, line for line; a third would have had to as well.
 */
export function getApiBase(): string {
  const base = (api.defaults.baseURL || '').replace(/\/$/, '');
  return base.startsWith('http') ? base : window.location.origin + base;
}

/**
 * Can this browser reach the API right now? `navigator.onLine` and the window's
 * `offline` event only report what the operating system thinks, and they can be
 * wrong while requests work (VPNs, virtual adapters, some Windows and Chrome
 * builds), so a person who wants to know is answered by a real request to the
 * public health route. `no-cors`: any answer at all proves the network, so CORS
 * and the server's own state have no say in it. The one definition.
 */
export async function apiReachable(timeoutMs = 6000): Promise<boolean> {
  const origin = getApiBase().replace(/\/api\/v\d+\/?$/, '');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    await fetch(`${origin}${V2_ENABLED ? '/api/v2/health' : '/health'}`, { method: 'GET', mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The message a human should be shown for a caught error — one definition
 * (WS-L L.11). `errMsg` was hand-written in three panels with a body that
 * predates the `{error:{…}}` unwrap below, so a module or permission refusal
 * rendered as the literal "[object Object]" on those three screens and
 * correctly everywhere else.
 *
 * This RETURNS a string and never throws, which is what a `catch` block that
 * only wants to say something to the user needs. `safeError` below re-THROWS a
 * normalised `Error` (carrying `status`/`code`) and is what an API wrapper
 * needs; the two are different jobs, which is why one could not simply be
 * pointed at the other.
 */
export function errorText(error: any, fallback = 'Something went wrong'): string {
  const data = error?.response?.data;
  if (data) {
    const structured = data.error && typeof data.error === 'object' ? data.error : null;
    const msg =
      data.message ||
      structured?.message ||
      (typeof data.error === 'string' ? data.error : null) ||
      data.errors?.[0]?.msg;
    if (msg) return String(msg);
  }
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

// Categories API
const safeError = (error: any) => {
  if (!error || !error.response) {
    throw error;
  }
  const { status, data } = error.response;

  // `data.error` is a STRING on some endpoints but a structured object
  // ({ code, message, moduleKey, … }) on module/permission refusals. Using it
  // blindly stringified the object, so users were shown the literal text
  // "[object Object]" instead of the reason. Unwrap the object form first.
  const structured = data?.error && typeof data.error === 'object' ? data.error : null;
  const message =
    data?.message ||
    structured?.message ||
    (typeof data?.error === 'string' ? data.error : null) ||
    data?.errors?.[0]?.msg ||
    'Something went wrong. Please try again.';
  const code = data?.code || structured?.code || data?.errorCode;

  const wrapped = new Error(message) as Error & { status?: number; code?: string };
  wrapped.status = status;
  if (code) {
    wrapped.code = code;
  }
  throw wrapped;
};

export const categoriesAPI = {
  /** Staff detail includes the page body, intentionally omitted from the category tree. */
  getById: async (id: string) => {
    try {
      const response = await api.get(`/categories/${id}`);
      return response.data;
    } catch (error) {
      safeError(error);
    }
  },
  /** Active categories (the old default); `{ active: 'all' }` = every state (the Categories screen). */
  list: async (params?: { active?: boolean | 'all' }) => {
    try {
      const response = await api.get('/categories', params ? { params } : undefined);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  create: async (data: any) => {
    try {
      const response = await api.post('/categories', data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  update: async (id: string, data: any) => {
    try {
      const response = await api.put(`/categories/${id}`, data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  delete: async (id: string) => {
    try {
      const response = await api.delete(`/categories/${id}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
};

// Brands API
/** One "Shop by range" chip a brand page can show: a product form or a top-level category. */
export interface BrandRange {
  /** What the saved order holds for it: `form:<value>` or `cat:<category id>`. */
  entry: string;
  kind: 'form' | 'category';
  label: string;
  category_id?: string | null;
  /** The brand's active products in it. */
  count: number;
}
export interface BrandRanges { range_order: string[]; ranges: BrandRange[] }

export const brandsAPI = {
  list: async (params?: { active?: boolean; featured?: boolean }) => {
    try {
      const response = await api.get('/brands', { params });
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  getBySlug: async (slug: string) => {
    try {
      const response = await api.get(`/brands/slug/${slug}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  getById: async (id: string) => {
    try {
      const response = await api.get(`/brands/${id}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  create: async (data: any) => {
    try {
      const response = await api.post('/brands', data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  update: async (id: string, data: any) => {
    try {
      const response = await api.put(`/brands/${id}`, data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  delete: async (id: string) => {
    try {
      const response = await api.delete(`/brands/${id}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  // ── Product display order (migration 214) ──────────────────────
  /** This brand's products, already sorted by its current saved order
   *  (ranked first, then A→Z for anything not yet placed). */
  listProducts: async (brandId: string) => {
    try {
      const response = await api.get(`/brands/${brandId}/products`);
      return response.data?.data ?? [];
    } catch (error: any) {
      safeError(error);
    }
  },
  saveProductOrder: async (brandId: string, order: string[]) => {
    try {
      const response = await api.put(`/brands/${brandId}/products/order`, { order });
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  // ── "Shop by range" order (RANGE-ORDER, tenant migration 386) ──
  /** The brand page's ranges (its product forms and top-level categories, with
   *  product counts, largest first) and its saved order (`[]` = automatic). */
  listRanges: async (brandId: string): Promise<BrandRanges> => {
    try {
      const response = await api.get(`/brands/${brandId}/ranges`);
      const d = response.data ?? {};
      return {
        range_order: Array.isArray(d.range_order) ? d.range_order : [],
        ranges: Array.isArray(d.ranges) ? d.ranges : [],
      };
    } catch (error: any) {
      safeError(error);
      throw error;
    }
  },
  /** Save the brand page's range order, first to last; `[]` = back to automatic. */
  saveRangeOrder: async (brandId: string, order: string[]) => {
    try {
      const response = await api.put(`/brands/${brandId}`, { rangeOrder: order });
      return response.data;
    } catch (error: any) {
      safeError(error);
      throw error;
    }
  },
  exportProductOrder: async (brandId: string, brandSlug?: string) => {
    const response = await api.get(`/brands/${brandId}/products/export`, { responseType: 'blob' });
    const blob = response.data instanceof Blob ? response.data : new Blob([response.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${brandSlug || 'brand'}-product-order.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  },
  importProductOrder: async (brandId: string, file: File): Promise<{ matched: number; unmatched: number; totalRows: number }> => {
    const form = new FormData();
    form.append('file', file);
    try {
      const response = await api.post(`/brands/${brandId}/products/import`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return response.data;
    } catch (error: any) {
      safeError(error);
      throw error;
    }
  },
};

// Size Charts API
export const sizeChartsAPI = {
  list: async (params?: { search?: string }) => {
    try {
      const response = await api.get('/size-charts', { params });
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  getById: async (id: string | any) => {
    try {
      const normalizedId = typeof id === 'string' ? id.trim() : (id?.toString?.() || String(id));
      const response = await api.get(`/size-charts/${normalizedId}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  create: async (data: any) => {
    try {
      const response = await api.post('/size-charts', data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  update: async (id: string | any, data: any) => {
    try {
      const normalizedId = typeof id === 'string' ? id.trim() : (id?.toString?.() || String(id));
      const response = await api.put(`/size-charts/${normalizedId}`, data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  delete: async (id: string | any) => {
    try {
      const normalizedId = typeof id === 'string' ? id.trim() : (id?.toString?.() || String(id));
      const response = await api.delete(`/size-charts/${normalizedId}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
};

export const attributesAPI = {
  list: async (params?: { isActive?: boolean }) => {
    try {
      const response = await api.get('/attributes', { params });
      // Response format: { success: true, data: [...] } or array
      const data = response.data;
      if (data?.success && Array.isArray(data.data)) {
        return data.data;
      }
      return Array.isArray(data) ? data : (data?.data || []);
    } catch (error: any) {
      console.error('Failed to fetch attributes:', error);
      safeError(error);
      return [];
    }
  },
  getBySlug: async (slug: string) => {
    try {
      // Backend route: GET /api/v1/attributes/:slug
      const response = await api.get(`/attributes/${slug}`);
      // Response format: { success: true, data: {...} }
      const data = response.data;
      if (data?.success && data.data) {
        return data.data;
      }
      return data?.data || data;
    } catch (error: any) {
      safeError(error);
    }
  },
  getById: async (id: string) => {
    try {
      // Backend route: GET /api/v1/attributes/:id (using ID, not slug)
      const response = await api.get(`/attributes/${id}`);
      // Response format: { success: true, data: {...} }
      const data = response.data;
      if (data?.success && data.data) {
        return data.data;
      }
      return data?.data || data;
    } catch (error: any) {
      safeError(error);
    }
  },
  create: async (data: {
    name: string;
    slug?: string;
    type: 'text' | 'color' | 'image' | 'select';
    chartType?: 'none' | 'size' | 'color' | 'measurement' | 'table';
    description?: string;
    imageUrl?: string;
    isActive?: boolean;
    order?: number;
  }) => {
    try {
      const response = await api.post('/attributes', data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  update: async (id: string, data: {
    name?: string;
    slug?: string;
    type?: 'text' | 'color' | 'image' | 'select';
    chartType?: 'none' | 'size' | 'color' | 'measurement' | 'table';
    description?: string;
    imageUrl?: string;
    isActive?: boolean;
    order?: number;
  }) => {
    try {
      const response = await api.put(`/attributes/${id}`, data);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
  delete: async (id: string) => {
    try {
      const response = await api.delete(`/attributes/${id}`);
      return response.data;
    } catch (error: any) {
      safeError(error);
    }
  },
};

// Attribute Values API - Uses existing backend routes: /attributes/:id/values
export const attributeValuesAPI = {
  // Get values by attribute slug (public endpoint)
  // Backend route: GET /api/v1/attributes/:slug/values
  getByAttributeSlug: async (attributeSlug: string, params?: { isActive?: boolean }) => {
    try {
      const queryParams: any = {};
      if (params?.isActive !== undefined) {
        queryParams.isActive = params.isActive;
      }
      const response = await api.get(`/attributes/${attributeSlug}/values`, { params: queryParams });
      // Response format: { success: true, data: [...] } or array
      const data = response.data;
      if (data?.success && Array.isArray(data.data)) {
        return data.data;
      }
      return Array.isArray(data) ? data : (data?.data || []);
    } catch (error: any) {
      console.error('Failed to fetch attribute values:', error);
      safeError(error);
      return [];
    }
  },
  // Get values by attribute ID (for admin - needs to find attribute first)
  getAll: async (params?: { attributeId?: string | any; isActive?: boolean }) => {
    try {
      // Backend doesn't have direct /attribute-values endpoint
      // We need to get attribute slug first, then use getByAttributeSlug
      if (!params?.attributeId) {
        throw new Error('attributeId is required');
      }

      // Normalize attributeId to string (handles MongoDB ObjectId buffers/objects)
      let normalizedAttributeId: string;
      if (typeof params.attributeId === 'string') {
        normalizedAttributeId = params.attributeId.trim();
      } else if (params.attributeId && typeof params.attributeId === 'object') {
        // Handle MongoDB ObjectId objects (buffer or object with toString)
        if (params.attributeId.toString && typeof params.attributeId.toString === 'function') {
          normalizedAttributeId = params.attributeId.toString();
        } else if (params.attributeId._id) {
          normalizedAttributeId = String(params.attributeId._id);
        } else if (params.attributeId.id) {
          normalizedAttributeId = String(params.attributeId.id);
        } else {
          throw new Error('Invalid attributeId format');
        }
      } else {
        normalizedAttributeId = String(params.attributeId);
      }

      if (!normalizedAttributeId) {
        throw new Error('Invalid attributeId');
      }

      // Get attribute to find its slug
      const attrResponse = await attributesAPI.getById(normalizedAttributeId);
      const attribute = attrResponse?.data || attrResponse;
      if (!attribute || !attribute.slug) {
        throw new Error('Attribute not found or missing slug');
      }

      // Use the slug-based endpoint
      return await attributeValuesAPI.getByAttributeSlug(attribute.slug, { isActive: params.isActive });
    } catch (error: any) {
      console.error('Failed to fetch attribute values:', error);
      safeError(error);
      return [];
    }
  },
  create: async (attributeId: string | any, data: {
    name: string;
    slug?: string;
    value?: string;
    description?: string;
    imageUrl?: string;
    sizeChart?: string;
    isActive?: boolean;
    order?: number;
  }) => {
    try {
      // Normalize attributeId to string (handles MongoDB ObjectId buffers/objects)
      let normalizedId: string;
      if (typeof attributeId === 'string') {
        normalizedId = attributeId.trim();
      } else if (attributeId && typeof attributeId === 'object') {
        if (attributeId.toString && typeof attributeId.toString === 'function') {
          normalizedId = attributeId.toString();
        } else if (attributeId._id) {
          normalizedId = String(attributeId._id);
        } else if (attributeId.id) {
          normalizedId = String(attributeId.id);
        } else {
          normalizedId = String(attributeId);
        }
      } else {
        normalizedId = String(attributeId);
      }

      // Backend route: POST /api/v1/attributes/:id/values
      const response = await api.post(`/attributes/${normalizedId}/values`, data);
      // Response format: { success: true, message: "...", data: {...} }
      const responseData = response.data;
      if (responseData?.success && responseData.data) {
        return responseData.data;
      }
      return responseData?.data || responseData;
    } catch (error: any) {
      safeError(error);
    }
  },
  update: async (attributeId: string | any, valueId: string | any, data: {
    name?: string;
    slug?: string;
    value?: string;
    description?: string;
    imageUrl?: string;
    sizeChart?: string;
    isActive?: boolean;
    order?: number;
  }) => {
    try {
      // Normalize IDs to strings (handles MongoDB ObjectId buffers/objects)
      let normalizedAttributeId: string;
      let normalizedValueId: string;

      // Normalize attributeId
      if (typeof attributeId === 'string') {
        normalizedAttributeId = attributeId.trim();
      } else if (attributeId && typeof attributeId === 'object') {
        if (attributeId.toString && typeof attributeId.toString === 'function') {
          normalizedAttributeId = attributeId.toString();
        } else if (attributeId._id) {
          normalizedAttributeId = String(attributeId._id);
        } else if (attributeId.id) {
          normalizedAttributeId = String(attributeId.id);
        } else {
          normalizedAttributeId = String(attributeId);
        }
      } else {
        normalizedAttributeId = String(attributeId);
      }

      // Normalize valueId
      if (typeof valueId === 'string') {
        normalizedValueId = valueId.trim();
      } else if (valueId && typeof valueId === 'object') {
        if (valueId.toString && typeof valueId.toString === 'function') {
          normalizedValueId = valueId.toString();
        } else if (valueId._id) {
          normalizedValueId = String(valueId._id);
        } else if (valueId.id) {
          normalizedValueId = String(valueId.id);
        } else {
          normalizedValueId = String(valueId);
        }
      } else {
        normalizedValueId = String(valueId);
      }

      // Backend route: PUT /api/v1/attributes/:id/values/:valueId
      const response = await api.put(`/attributes/${normalizedAttributeId}/values/${normalizedValueId}`, data);
      // Response format: { success: true, message: "...", data: {...} }
      const responseData = response.data;
      if (responseData?.success && responseData.data) {
        return responseData.data;
      }
      return responseData?.data || responseData;
    } catch (error: any) {
      safeError(error);
    }
  },
  delete: async (attributeId: string | any, valueId: string | any) => {
    try {
      // Normalize IDs to strings (handles MongoDB ObjectId buffers/objects)
      let normalizedAttributeId: string;
      let normalizedValueId: string;

      // Normalize attributeId
      if (typeof attributeId === 'string') {
        normalizedAttributeId = attributeId.trim();
      } else if (attributeId && typeof attributeId === 'object') {
        if (attributeId.toString && typeof attributeId.toString === 'function') {
          normalizedAttributeId = attributeId.toString();
        } else if (attributeId._id) {
          normalizedAttributeId = String(attributeId._id);
        } else if (attributeId.id) {
          normalizedAttributeId = String(attributeId.id);
        } else {
          normalizedAttributeId = String(attributeId);
        }
      } else {
        normalizedAttributeId = String(attributeId);
      }

      // Normalize valueId
      if (typeof valueId === 'string') {
        normalizedValueId = valueId.trim();
      } else if (valueId && typeof valueId === 'object') {
        if (valueId.toString && typeof valueId.toString === 'function') {
          normalizedValueId = valueId.toString();
        } else if (valueId._id) {
          normalizedValueId = String(valueId._id);
        } else if (valueId.id) {
          normalizedValueId = String(valueId.id);
        } else {
          normalizedValueId = String(valueId);
        }
      } else {
        normalizedValueId = String(valueId);
      }

      // Backend route: DELETE /api/v1/attributes/:id/values/:valueId
      const response = await api.delete(`/attributes/${normalizedAttributeId}/values/${normalizedValueId}`);
      // Response format: { success: true, message: "...", data: {...} }
      const responseData = response.data;
      if (responseData?.success && responseData.data) {
        return responseData.data;
      }
      return responseData?.data || responseData;
    } catch (error: any) {
      safeError(error);
    }
  },
};

// Vendors API
export const vendorsAPI = {
  // `state` (GST state code) and `licence` ('expiring' | 'expired') are server
  // filters too — the open shape keeps this in step with the route instead of
  // forcing a type edit for every filter the buyer's list grows.
  list: async (params?: { status?: string; is_active?: boolean; search?: string } & Record<string, any>) => {
    try {
      const response = await api.get('/vendors', { params });
      const data = response.data;
      if (data?.success && Array.isArray(data.data)) return data.data;
      return Array.isArray(data) ? data : (data?.data || []);
    } catch (error: any) { safeError(error); return []; }
  },
  getById: async (id: string) => {
    try {
      const response = await api.get(`/vendors/${id}`);
      const data = response.data;
      return data?.data || data;
    } catch (error: any) { safeError(error); }
  },
  /**
   * The vendor row now carries terms, licences and a TDS/MSME profile, and
   * `createVendor` introspects its columns (#199/#226) — so the payload is
   * deliberately open rather than a fixed literal that would have to be
   * widened again with every migration. The server validates every term.
   */
  create: async (data: {
    business_name: string; slug: string; gst_number?: string; pan_number?: string;
    bank_details?: Record<string, any>; commission_pct?: number; logo_url?: string;
    is_active?: boolean; customer_id?: string;
  } & Record<string, any>) => {
    try {
      const response = await api.post('/vendors', data);
      return response.data?.data || response.data;
    } catch (error: any) { safeError(error); }
  },
  update: async (id: string, data: Partial<{
    business_name: string; slug: string; gst_number: string; pan_number: string;
    bank_details: Record<string, any>; commission_pct: number; logo_url: string;
    is_active: boolean;
  }> & Record<string, any>) => {
    try {
      const response = await api.put(`/vendors/${id}`, data);
      return response.data?.data || response.data;
    } catch (error: any) { safeError(error); }
  },
  /**
   * The term vocabulary, from the server. Read once by the vendor form so a
   * word like "freight to pay" is defined in ONE place; `available: false`
   * means this store has not had migration 216 yet and the form says so.
   */
  termsMeta: async () => {
    try {
      const response = await api.get('/vendors/terms/meta');
      return response.data?.data || response.data;
    } catch (error: any) { safeError(error); return null; }
  },
  updateStatus: async (id: string, status: 'pending' | 'approved' | 'suspended' | 'rejected') => {
    try {
      const response = await api.put(`/vendors/${id}/status`, { status });
      return response.data?.data || response.data;
    } catch (error: any) { safeError(error); }
  },
  delete: async (id: string) => {
    try {
      const response = await api.delete(`/vendors/${id}`);
      return response.data;
    } catch (error: any) { safeError(error); }
  },
  // Mint a vendor-portal share link (no login for the supplier). Returns { token, path }.
  mintPortalToken: async (id: string, opts?: { label?: string; expiresAt?: string | null }) => {
    const response = await api.post(`/vendors/${id}/portal-token`, opts || {});
    return response.data?.data || response.data;
  },
  /**
   * EVERY supplier, not the first page: the server answers at most 200 a call (50 unless asked), so a store
   * with more suppliers than that saw only the newest and its counts and search were wrong. Errors throw.
   */
  listAll: async (params?: Record<string, any>) => {
    const out: any[] = [];
    for (let guard = 0; guard < 50; guard++) {
      const response = await api.get('/vendors', { params: { ...(params || {}), limit: 200, offset: out.length } });
      const page: any = response.data;
      const rows: any[] = Array.isArray(page) ? page : (page?.data || []);
      out.push(...rows);
      const total = Number(page?.total ?? out.length);
      if (!rows.length || out.length >= total) break;
    }
    return out;
  },
  /** The portal links a supplier was handed, newest first: label, first characters, expiry, live/expired/revoked. */
  portalLinks: async (id: string) => {
    const response = await api.get(`/vendors/${id}/portal-links`);
    const data = response.data;
    return Array.isArray(data) ? data : (data?.data || []);
  },
  /** Revoke one portal link: it opens nothing from then on. */
  revokePortalLink: async (id: string, linkId: string) => {
    const response = await api.post(`/vendors/${id}/portal-links/${linkId}/revoke`, {});
    return response.data?.data || response.data;
  },
};

// Orders API
/**
 * What to do about the customer's money when an order is cancelled. Mirrors
 * `CancellationRefundInput` in backend/src/db/queries/refunds.ts — the backend
 * is the authority; this is here so the cancel dialog can't send a shape the
 * refund engine does not understand.
 *
 *   gateway        reverse the Razorpay payment now
 *   bank_transfer  already refunded by hand — `reference` is the proof
 *   adjustment     carried onto another order — `adjustedOrderNumber` says which
 *   store_credit   kept with us as credit
 *   record_only    open the refund, decide the rail later (the safe default)
 *   none           record nothing
 */
export interface OrderCancelRefund {
  mode: 'gateway' | 'bank_transfer' | 'store_credit' | 'adjustment' | 'record_only' | 'none';
  reference?: string;
  adjustedOrderNumber?: string;
  reason?: string;
}

/**
 * One row of `GET /orders/:id/communications` — a message that was actually
 * attempted for this order (order confirmation, shipping update, OTP…).
 * `status`/`provider`/`error` are rendered exactly as the provider reported
 * them: "sent"/"accepted" is proof the gateway took it, NOT proof of delivery
 * (WhatsApp/SMS never report delivery back to us — see
 * cart_communication_log_2026_09_04). Never relabel this as "Delivered".
 */
export interface OrderCommunicationEntry {
  id: string;
  channel: string;
  event: string;
  recipient: string | null;
  status: string;
  provider: string | null;
  provider_message_id: string | null;
  error: string | null;
  /** Why the hub REFUSED to send — template missing, consent, quiet hours. */
  skipped_reason?: string | null;
  deferred_until?: string | null;
  purpose_category?: string | null;
  /** Catalogue title for the event ("Order Confirmation"). */
  title?: string | null;
  description?: string | null;
  /** The template body this send used — the store's override, else the platform default. */
  body?: string | null;
  actor_name: string | null;
  is_automated: boolean;
  created_at: string;
  /** The customer leg of an order message (phone, email, chain, push), when the row is one. */
  leg?: string | null;
  /** Why a failed send failed, as a class: recipient, unreachable, account, template, passing. */
  fail?: string | null;
  /** The failed row this one sends again, when it is a Send again. */
  resend_of?: string | null;
  /** Staff may send it again now: it failed for good, nothing of the order is still on its way,
   *  and no later send of the same message went (growcord-rs ORDER-MSG-2 D). */
  resendable?: boolean;
}

/** What `POST /orders/:id/apply-discount` hands back — the server's own
 *  recomputed figures (via computeOrderTotals), never derived client-side. */
export interface ApplyOrderDiscountResult {
  discount: number;
  total: number;
  message: string;
}

/** One line a cancellation names. `sku` OR `variationId` identifies it. */
export interface CancelLineInput {
  sku?: string;
  variationId?: string;
  qty: number;
  reason?: string;
}

/** What `POST /orders/:id/items/preview` answers — every figure server-computed. */
export interface OrderItemsPreview {
  lines: Array<{
    product_id: string; variation_id: string | null; sku: string; product_name: string;
    quantity: number; mrp: number; price: number; line_total: number; price_source: string | null;
  }>;
  subtotal: number; discount: number; tax: number;
  shipping_cost: number; cod_fee: number; total: number;
  current_total: number;
  /** total − current_total. Negative = the order gets cheaper. */
  difference: number;
  /** null = the save is allowed; a string = why it is not. */
  editable: string | null;
}

/**
 * What `POST /orders/:id/cancel-items/preview` answers.
 * `credit_note` is the part nobody could see before: whether cancelling will
 * raise a GST credit note against an already-issued tax invoice.
 */
export interface CancelItemsPreview {
  allowed: boolean;
  blocked_reason: string | null;
  cancels_everything: boolean;
  lines: Array<{
    sku: string; product_name: string;
    cancel_qty: number; remaining_qty: number; restock_units: number;
  }>;
  units_cancelled: number;
  current_total: number;
  new_total: number;
  refund_amount: number;
  new_tax: number;
  credit_note: {
    will_raise: boolean;
    against_invoice: string | null;
    settlement: 'bank' | 'credit_note';
    note: string;
  };
  /**
   * HOW the money can go back, resolved from the order's own payment.
   * `null` when nothing was collected. `method: 'gateway'` is a real Razorpay
   * reversal; every other rail needs a person to move the money.
   */
  refund_rail: {
    method: 'gateway' | 'bank_transfer' | 'store_credit' | 'adjustment' | null;
    reason: string | null;
    automatic: boolean;
    refundable: number;
    /** True ⇒ confirming OPENS the refund; a manager still has to sign it off. */
    needs_approval: boolean;
  } | null;
  money_back_owed: boolean;
}

/** What the real cancellation hands back. */
export interface CancelItemsResult {
  order_id?: string;
  total?: number;
  fully_cancelled?: boolean;
  refund_delta?: number;
  cancelled_lines?: Array<{ sku: string; product_name: string; cancelled: number; remaining: number }>;
  credit_note_outcome?: {
    creditNote: { id: string; number: string; total: number; status: string } | null;
    openedRefund: boolean;
    /** ⚠️ `sent: false` means the money has NOT gone back yet. */
    refund: { id: string; status: string; method: string | null; sent: boolean; message: string } | null;
    reason: string;
    message: string;
  };
  restock_outcome?: any;
  refund_outcome?: any;
}

/** One outbound link, shortened for one channel. */
export interface OrderChannelLink {
  /** What to send: the short URL when shortening worked, the long one otherwise. */
  url: string;
  longUrl: string;
  shortened: boolean;
  /** Whether it fits the 30-character DLT variable slot. Only SMS is rejected over it. */
  fits: boolean;
  reason?: 'disabled' | 'not_a_url' | 'no_shortener' | 'provider_failed';
}

export interface OrderLinkGroup {
  key: string;
  label: string;
  purpose: string;
  longUrl: string;
  /**
   * ONE short link for this destination. It used to be three (one per channel)
   * for the same pay page, which left the desk choosing between near-identical
   * URLs; the per-channel split still applies to messages the system sends
   * itself, where it can actually say which one earned the click.
   */
  link: OrderChannelLink;
}

/** `GET /orders/:id/fulfilment-guidance` — see `ordersAPI.fulfilmentGuidance`. */
export interface FulfilmentGuidanceLocation {
  location_id: string;
  bin_code: string;
  aisle_code: string | null;
  pick_sequence: number | null;
  batch_id: string | null;
  batch_number: string | null;
  expiry_date: string | null;
  qty_here: number;
  take: number;
  walk_order: number;
}

export interface FulfilmentGuidanceLine {
  order_item_id: string | null;
  variation_id: string | null;
  sku: string;
  name: string;
  ordered: number;
  state: 'binned' | 'pool' | 'unknown_sku';
  note: string | null;
  locations: FulfilmentGuidanceLocation[];
  binned_available: number;
  pool_available: number | null;
  pool_source: 'ledger' | 'legacy_column' | 'never_ledgered';
  short: number;
}

export interface FulfilmentGuidanceParcel {
  id: string;
  parcel_code: string;
  status: string;
  weight_g: number | null;
  tare_g: number | null;
  box_name: string | null;
  box_code: string | null;
  length_cm: number | null;
  breadth_cm: number | null;
  height_cm: number | null;
  packed_at: string | null;
  packed_by_name: string | null;
  awb: string | null;
  shipment_number: string | null;
  label_print_count: number | null;
  label_printed_at: string | null;
  /**
   * BENCH-ONE-BOX-1 (owner 5 Dec 2026, order SM-14399). Absent from an older server.
   * `booking_state`: the floor's courier booking of the box: `none` (sealed, NOT booked: nothing books it by itself),
   * `waiting` / `booking` (being booked), `failed`, `held`, `manual` (sent by hand), `attached` (it has a shipment).
   */
  booking_state?: string | null;
  /** Units in this box, and units the order asks for: fewer is a part box (its label is a part label). */
  units?: number | null;
  order_units?: number | null;
  /** The order lines not all in this box: units missing from it, units of the line in other boxes. */
  missing?: Array<{ sku: string; name: string; qty: number; elsewhere: number }> | null;
  /** The floor by order line works this order (its boxes are packed and booked on the Bench). */
  on_floor?: boolean | null;
  /** `cod` or `prepaid`; for cash on delivery what this box's booking collects and what the order is due (rupees as text). */
  payment?: string | null;
  cod_amount?: string | null;
  order_due?: string | null;
  /** Review 1 S5: the order was sent by hand (an entry with a tracking number), or booked in admin Ship with a shipment no box carries yet. */
  sent_by_hand?: boolean | null;
  admin_booked?: boolean | null;
}

export interface FulfilmentGuidance {
  order_id: string;
  order_number: string | null;
  warehouse_id: string | null;
  warehouse_name: string | null;
  summary: string;
  binned_lines: number;
  pool_lines: number;
  lines: FulfilmentGuidanceLine[];
  pick: { status: string | null; reference: string | null; completed_at: string | null };
  parcels: FulfilmentGuidanceParcel[];
  withheld: string[];
}

async function buildOrderCsv({
  filters = {}, selected, lines, invoicedOnly, signal, progress = () => {},
}: {
  filters?: Record<string, string | boolean | undefined>;
  selected?: ExportOrder[];
  lines?: boolean;
  invoicedOnly?: boolean;
  signal?: AbortSignal;
  progress?: (phase: string, done: number, total: number) => void;
}) {
  const store = getTenantApiKey();
  const check = () => {
    if (signal?.aborted) throw new Error('Export cancelled.');
    if (getTenantApiKey() !== store) throw new Error('The store changed. Start the export again.');
  };
  return collectOrderCsv({
    selected, lines, invoicedOnly, progress, check,
    page: async (offset, limit) => {
      const { data } = await api.get('/orders', { params: { ...filters, limit, offset }, signal });
      const rows = Array.isArray(data) ? data : data?.data?.data ?? data?.data;
      return { rows, total: Number(data?.total ?? data?.data?.total ?? rows?.total) };
    },
    csv: async ids => {
      const response = await api.get('/orders/export/csv', {
        params: { ...filters, ids: ids.join(','), lines: lines || undefined },
        responseType: 'blob', signal,
      });
      return response.data instanceof Blob ? response.data : new Blob([response.data]);
    },
  });
}

/** A courier as answered: `code` only when it is one Growcord can track. */
export interface TypedCourier { name: string; code: string | null }

/** One detail a channel asks for, as the connection's profile stores it (CHANNEL-STEPS-31DEC). */
export interface ChannelAsk {
  key: string; step: string; kind: string; label: string;
  hint?: string | null; required: boolean; options?: string[]; role?: string | null;
}

/** `GET /orders/:id/channel-details`: the asks with their answers. Absent `asks` is a backend without this. */
export interface ChannelDetails {
  ships: string;
  note?: string | null;
  channel?: { code?: string; label?: string; tone?: string; order_ref?: string };
  confirmed?: boolean;
  scanned?: boolean;
  has_manifest?: boolean;
  asks: Array<ChannelAsk & { code?: string | null; print_path?: string | null; step_words?: string; answered?: boolean; value?: string | null; by_name?: string | null; at?: string | null; yours?: boolean }>;
  missing?: string[];
}

export const ordersAPI = {
  channelDetails: async (id: string) => (await api.get(`/orders/${id}/channel-details`)).data as ChannelDetails | undefined,
  /** Opens a held channel file (`print_path`) in a new tab; answers the words when it could not. */
  printChannelFile: async (path: string): Promise<string | null> => {
    try {
      const { data } = await v2http.get(path, { responseType: 'blob' });
      const url = URL.createObjectURL(data as Blob);
      const tab = window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return tab ? null : 'Your browser blocked the print window. Allow pop-ups for this site.';
    } catch (err) {
      return await blobErrorMessage(err, 'The file could not be printed.');
    }
  },
  saveChannelDetail: async (id: string, body: { key: string; value?: string | number | boolean | TypedCourier; pdf_base64?: string }) =>
    (await api.post(`/orders/${id}/channel-details`, body)).data as ChannelDetails | undefined,
  platformFile: async (id: string, body: { kind: 'label' | 'manifest'; awb: string; carrier: string; pdf_base64: string }) =>
    (await api.post(`/orders/${id}/platform-file`, body)).data,
  /**
   * WHERE THIS ORDER'S GOODS PHYSICALLY ARE — bin, FEFO batch, walking order.
   *
   * Read-only and it never allocates: opening an order to see where its stock
   * sits must not reserve it. A SKU that is not in a bin comes back with the
   * plain sentence "not binned; stock is in the general pool" rather than an
   * empty row, which on this store is the truthful answer for almost
   * everything. `withheld[]` names anything the server could not read.
   */
  fulfilmentGuidance: async (orderId: string) => {
    const response = await api.get(`/orders/${orderId}/fulfilment-guidance`);
    // Both-ways: the shared interceptor usually unwraps `{success,data}` to
    // `data` already (#228/#230's family), but every other reader in this file
    // guards it and so does this one.
    return (response.data?.data ?? response.data) as FulfilmentGuidance;
  },
  /**
   * Open a parcel's 4×6 shipping label in a new tab.
   *
   * Through the shared axios client, so the tenant key, the bearer token and
   * the base URL are the ones every other call uses. `blobErrorMessage` is the
   * ONE reader of a failed blob body — without it a PDF route's error is an
   * unreadable Blob and the page can only say "something went wrong" (#333).
   */
  openParcelLabel: async (parcelId: string): Promise<string | null> => {
    try {
      const response = await api.get(
        `/wms/pack/parcels/${encodeURIComponent(parcelId)}/label.pdf`,
        { responseType: 'blob' });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return w ? null : 'Your browser blocked the label window — allow pop-ups for this site.';
    } catch (err) {
      return await blobErrorMessage(err, 'The label could not be printed.');
    }
  },
  /**
   * Every link this order can send a customer — one per destination.
   *
   * Separate from the order payload because minting them calls the shortener:
   * folding it into the order fetch would put a third-party round trip in front
   * of the screen everyone opens all day.
   */
  links: async (orderId: string) => {
    const response = await api.get(`/orders/${orderId}/links`);
    // The shared interceptor has ALREADY unwrapped `{success,data}` down to
    // `data`, so `response.data.data` is undefined and the card's `data.links`
    // threw — surfacing as "Could not load links" on an endpoint that was
    // answering 200 the whole time. Same interceptor family as #228/#230; every
    // other reader in this file uses the both-ways form below.
    return (response.data?.data ?? response.data) as { orderId: string; links: OrderLinkGroup[] };
  },
  /** All matching orders, including orders outside the current page. */
  exportCsv: buildOrderCsv,
  /** Manually create a sales order (prices resolve server-side; B2B applies when customerId given). */
  createManual: async (data: {
    items: Array<{ productId: string; variationId?: string; sku?: string; quantity: number; unitPrice?: number; discountPercent?: number }>;
    shippingAddress: Record<string, any>;
    billingAddress?: Record<string, any>;
    customerId?: string;
    /** "No account (one-off)": with no customerId, the phone neither finds nor creates a customer. */
    noAccount?: boolean;
    paymentMethod: 'cod' | 'prepaid';
    shippingCost?: number;
    discount?: number;
    discountReason?: string;
    gstin?: string;
    notes?: string;
    hold?: boolean;
  }, idempotencyKey?: string) => {
    // One key per submit (the caller makes it): a retry of that submit replays the first order, never a second.
    const response = await api.post('/orders/manual', data, idempotencyKey ? { headers: { 'X-Idempotency-Key': idempotencyKey } } : undefined);
    return response.data;
  },
  /** Replace order lines while payment is pending (repriced server-side). */
  updateItems: async (id: string, data: {
    items: Array<{ productId: string; variationId?: string; sku?: string; quantity: number; unitPrice?: number; discountPercent?: number }>;
    discount?: number; discountReason?: string; shippingCost?: number;
  }) => {
    const response = await api.put(`/orders/${id}/items`, data);
    return response.data;
  },
  /**
   * ISSUE the order's tax invoice — draw the number and freeze the document.
   *
   * Deliberately its own call, not a side effect of downloading: until
   * migration 226 merely VIEWING an invoice allocated a number out of the
   * store's gapless statutory series, so orders that were later cancelled (or
   * never paid) burned real invoice numbers. Idempotent — issuing twice returns
   * the same number and says `already_issued`.
   */
  issueInvoice: async (id: string): Promise<{ invoice_number: string; invoice_date: string; already_issued: boolean; order: any }> => {
    const response = await api.post(`/invoices/order/${id}/issue`);
    return response.data?.data ?? response.data;
  },

  /**
   * WHAT `updateItems` WOULD DO — server-priced, writes nothing.
   *
   * Item prices come from the B2B/batch waterfall and GST from each line's own
   * rate and place of supply, so the browser cannot compute the total it is
   * about to commit. This runs the same two functions the save runs and returns
   * their answer, which is what lets the edit dialog show a real figure.
   */
  previewItems: async (id: string, data: {
    items: Array<{ productId: string; variationId?: string; sku?: string; quantity: number }>;
    discount?: number; shippingCost?: number;
  }): Promise<OrderItemsPreview> => {
    const response = await api.post(`/orders/${id}/items/preview`, data);
    return response.data?.data ?? response.data;
  },

  /**
   * WHAT CANCELLING THESE LINES WOULD COST — writes nothing, restocks nothing.
   * Answers the four questions the dialog has to put in front of a human:
   * the new total, the refund, the units going back on the shelf, and whether a
   * CREDIT NOTE will be raised because a tax invoice is already out.
   */
  previewCancelItems: async (id: string, lines: CancelLineInput[]): Promise<CancelItemsPreview> => {
    const response = await api.post(`/orders/${id}/cancel-items/preview`, { lines });
    return response.data?.data ?? response.data;
  },

  /**
   * Cancel part of an order: some units of some lines. Restocks exactly those
   * units, reprices the order, and — when a tax invoice has been issued —
   * raises the credit note that corrects it (which also opens the refund, so
   * the caller must not open a second one).
   */
  cancelItems: async (id: string, data: {
    lines: CancelLineInput[];
    reason?: string;
    /**
     * `mode: 'send'` approves and SENDS the refund now — for a Razorpay order
     * that is a real gateway reversal. Anything else opens it and stops, which
     * is the default: money never moves because nobody said so.
     */
    refund?: { mode?: 'send' | 'record_only'; reference?: string; adjustedOrderNumber?: string; reason?: string };
  }): Promise<CancelItemsResult> => {
    const response = await api.post(`/orders/${id}/cancel-items`, data);
    return response.data?.data ?? response.data;
  },

  /**
   * Apply a manual discount (percent / flat amount / coupon code) to an order
   * that is still unpaid and unshipped — the same gate `PUT /orders/:id/items`
   * already applies. Totals and GST are always recomputed server-side via
   * computeOrderTotals; this never carries its own money math (rule 7a).
   */
  applyDiscount: async (id: string, data: {
    mode: 'percent' | 'amount' | 'coupon';
    value?: number;
    couponCode?: string;
    reason?: string;
  }): Promise<ApplyOrderDiscountResult> => {
    const response = await api.post(`/orders/${id}/apply-discount`, data);
    return response.data;
  },
  /** Waive the shipping fee or COD handling fee on an unpaid order (a retention
   *  lever — "we'll waive delivery if you complete this"). Doesn't touch items. */
  waiveCharge: async (id: string, charge: 'shipping' | 'cod', reason?: string) => {
    const response = await api.post(`/orders/${id}/waive-charge`, { charge, reason });
    return response.data;
  },
  /** Record a COD order settled outside the gateway (UPI/bank transfer/cash) —
   *  full or partial. Partial reduces what the courier collects on delivery;
   *  full flips payment_status to completed with no COD collection at all. */
  recordPayment: async (id: string, data: { amount: number; method: 'upi' | 'bank_transfer' | 'cash' | 'other'; reference?: string; notes?: string }) => {
    const response = await api.post(`/orders/${id}/record-payment`, data);
    return response.data;
  },
  /**
   * Patch order columns directly (`PUT /orders/:id`). The server whitelists
   * real columns, so send SNAKE_CASE column names — `shipping_address`,
   * `billing_address`. Used by the order address editor.
   */
  update: async (id: string, data: Record<string, any>) => {
    const response = await api.put(`/orders/${id}`, data);
    return response.data;
  },
  /** Shareable review-and-pay link for the order (Shopify-style). */
  getPayLink: async (id: string) => {
    const response = await api.get(`/orders/${id}/pay-link`);
    return response.data;
  },
  getAll: async (params?: {
    orderId?: string;
    mobileNumber?: string;
    status?: string;
    order_type?: 'retail' | 'b2b';
    limit?: number;
    page?: number;
    /** Backend pages orders by limit/offset, not page/pageSize — see routes/orders.ts. */
    offset?: number;
    startDate?: string;
    endDate?: string;
    search?: string;
  }) => {
    const response = await api.get('/orders', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/orders/${id}`);
    return response.data;
  },
  /** Send an order message on a channel staff pick (WhatsApp / SMS / Email).
   *  Backed by notifyCustomer(), so it uses the STORE's own credentials and
   *  reports the real provider error rather than a cheerful success. */
  notify: async (id: string, event: string, channel?: 'whatsapp' | 'sms' | 'email') => {
    const response = await api.post(`/orders/${id}/notify`, { event, channel });
    return response.data;
  },
  /**
   * The same message on SEVERAL channels at once — not the priority chain,
   * which sends WhatsApp and only falls back to SMS if that failed.
   *
   * A COD pay-link is the case that needs it: the store wants the link in the
   * customer's WhatsApp AND their inbox. Each channel is its own send with its
   * own row in the order's Communication Log, so a partial success names
   * exactly which one did not go and why.
   */
  notifyAll: async (id: string, event: string, channels: Array<'whatsapp' | 'sms' | 'email'>) => {
    const response = await api.post(`/orders/${id}/notify`, { event, channels });
    return response.data;
  },
  // "Confirmed" and "Completed" are just status transitions handled by /status
  // below — there never was a dedicated /confirm or /complete route.
  updateStatus: async (id: string, status: string, notes?: string, refund?: OrderCancelRefund) => {
    const response = await api.put(`/orders/${id}/status`, { status, notes, refund });
    return response.data;
  },
  /**
   * "How much can we still send back on this order?" — drives the cancellation
   * confirmation, so the operator sees the real paid/refundable figures and
   * whether there is an online payment to reverse before anything is cancelled.
   */
  refundable: async (idOrNumber: string) => {
    const response = await api.get(`/refunds/refundable/${encodeURIComponent(idOrNumber)}`);
    return response.data;
  },
  /**
   * The store's refund rules — read by the cancel dialog so it can say whether
   * the refund will actually go out on confirm, or wait for a manager.
   */
  refundConfig: async () => {
    const response = await api.get('/refunds/config');
    return response.data;
  },
  /** Confirm a pending order (shorthand for the pending → confirmed transition). */
  confirmOrder: async (id: string, notes?: string) => {
    const response = await api.put(`/orders/${id}/status`, { status: 'confirmed', notes });
    return response.data;
  },
  /** Park an order that needs attention without cancelling it. */
  holdOrder: async (id: string, reason?: string) => {
    const response = await api.put(`/orders/${id}/status`, { status: 'on_hold', notes: reason });
    return response.data;
  },
  /** Mark/clear "needs attention" — independent of order status. */
  setFlag: async (id: string, flagged: boolean, reason?: string, keepInvoice?: boolean) => {
    // `keep_invoice` (ORDER-FLAG-1): clearing the floor's invoice flag is a decision about the bill,
    // only the order page's buttons send it; a bare or bulk clear of such a flag is refused.
    const response = await api.put(`/orders/${id}/flag`, { flagged, reason, ...(keepInvoice ? { keep_invoice: true } : {}) });
    return response.data;
  },
  // Timestamped, append-only notes log — replaces the old single-overwrite
  // updateNotes, which called a PUT /:id/notes route that never existed.
  // `kind` follow_up is the Ship list's "Followed up" mark (TICKET-DESK-24 R3): an ordinary note with the person's name,
  // "Followed up" when no words are given. The answer is the order with its notes (`order_notes`).
  addNote: async (id: string, text: string, kind?: 'note' | 'follow_up') => {
    const response = await api.post(`/orders/${id}/notes`, kind ? { text, kind } : { text });
    return response.data;
  },
  sendEmail: async (id: string, type: 'confirmation' | 'update' | 'invoice', options?: { subject?: string; content?: string }) => {
    const payload: any = { type };
    if (options?.subject) payload.subject = options.subject;
    if (options?.content) payload.content = options.content;
    const response = await api.post(`/orders/${id}/send-email`, payload);
    return response.data;
  },
  getTimeline: async (id: string) => {
    const response = await api.get(`/orders/${id}/timeline`);
    return response.data;
  },
  /**
   * Every message actually sent for this order — order confirmation, shipping
   * updates, OTPs, manual notify sends — newest first. Backed by
   * `recordCommunication()`, hooked into `notifyCustomer()`; renders the
   * provider's own status/error, never an invented "delivered".
   */
  /** Send a message that failed for good again (growcord-rs ORDER-MSG-2 D). The server QUEUES it
   *  (it goes in a few seconds, on the same customer leg, to the order's details as they are now);
   *  409 when it cannot be sent again now, 429 within 10 minutes of the last ask. */
  resendCommunication: async (id: string, dispatchId: string) => {
    const response = await api.post(`/orders/${id}/communications/${dispatchId}/resend`, {});
    return response.data;
  },
  communications: async (id: string): Promise<OrderCommunicationEntry[]> => {
    const response = await api.get(`/orders/${id}/communications`);
    // The interceptor unwraps {success,data} → response.data IS the array;
    // fall back defensively in case a caller ever sees the raw envelope.
    const d: any = response.data;
    return Array.isArray(d) ? d : (d?.data ?? []);
  },
  cancelOrder: async (id: string, reason?: string) => {
    const response = await api.post(`/orders/${id}/cancel`, { reason });
    return response.data;
  },
  exportOrders: async (params?: { status?: string; startDate?: string; endDate?: string }) => {
    const { status, startDate: from, endDate: to } = params ?? {};
    return (await buildOrderCsv({ filters: { status, from, to } })).blob;
  },

  // ── ERP export (Excel "Order Items Export" layout the store's ERP imports) ──
  /** Watermark, config, recent runs + how many orders "since last export" holds right now. */
  erpExportStatus: async (): Promise<ErpExportStatus> => {
    const response = await api.get('/orders/export/erp/status');
    return response.data;
  },
  /** Dry run — resolved window + counts, writes nothing. */
  erpExportPreview: async (params: ErpExportRequest): Promise<ErpExportPreview> => {
    const response = await api.get('/orders/export/erp/preview', { params });
    return response.data;
  },
  /**
   * Downloads the workbook and records the run (advances the watermark).
   * The blob interceptor skips envelope unwrapping, so a JSON error body
   * (400 bad dates / 409 nothing to export) arrives as a Blob — read it back
   * into a message here so callers get a plain Error.
   */
  erpExport: async (body: ErpExportRequest & { config?: Partial<ErpExportConfig> }): Promise<{ blob: Blob; filename: string; run: ErpExportRunSummary | null }> => {
    try {
      const response = await api.post('/orders/export/erp', body, { responseType: 'blob' });
      const cd = String(response.headers?.['content-disposition'] ?? '');
      const m = cd.match(/filename="?([^";]+)"?/i);
      let run: ErpExportRunSummary | null = null;
      try {
        const raw = response.headers?.['x-export-run'];
        if (raw) run = JSON.parse(decodeURIComponent(String(raw)));
      } catch { /* summary is decoration */ }
      return { blob: response.data as Blob, filename: m?.[1] || `Order_Items_Export_${new Date().toISOString().slice(0, 10)}.xlsx`, run };
    } catch (err: any) {
      const data = err?.response?.data;
      if (data instanceof Blob) {
        try {
          const parsed = JSON.parse(await data.text());
          const e: any = new Error(parsed?.message || 'Export failed');
          e.status = err?.response?.status;
          throw e;
        } catch (inner: any) {
          if (inner?.message && inner.message !== 'Export failed') throw inner;
        }
      }
      throw err;
    }
  },
  /** Forget a recorded run so "since last export" covers its span again (orders.manage). */
  erpExportForgetRun: async (runId: string): Promise<{ watermark: string | null; last_run: ErpExportRun | null; runs: ErpExportRun[] }> => {
    const response = await api.delete(`/orders/export/erp/runs/${encodeURIComponent(runId)}`);
    return response.data;
  },

  // ── Sales attribution & ownership (migration 151) ──────────────────────────
  // Three separate people can be on one order — see the route comments in
  // backend/src/routes/orders.ts. `null` clears in both setters.

  /** Who is MANAGING this order now. */
  assign: async (orderId: string, assignedTo: string | null) => {
    const response = await api.put(`/orders/${encodeURIComponent(orderId)}/assign`, { assignedTo });
    return response.data?.data ?? response.data;
  },

  /** Who gets the SALES CREDIT for this order. */
  setSalesAgent: async (orderId: string, salesAgentId: string | null) => {
    const response = await api.put(`/orders/${encodeURIComponent(orderId)}/sales-agent`, { salesAgentId });
    return response.data?.data ?? response.data;
  },

  /** Every tracked step taken on this order, newest first. */
  activity: async (orderId: string, limit = 100) => {
    // This route spreads {items,total} at the TOP level of the envelope (like
    // the other list endpoints), so there is no `.data.data` to unwrap here.
    const response = await api.get(`/orders/${encodeURIComponent(orderId)}/activity`, { params: { limit } });
    return (response.data?.items ?? []) as any[];
  },

  /**
   * People this order desk may credit or assign to (orders.read).
   * NOT `staffAPI.list()`: that needs `staff.read` (which the junior staff role
   * lacks) and hides admins (who do create orders).
   */
  assignableStaff: async (): Promise<Array<{ id: string; name: string | null; role: string }>> => {
    const response = await api.get('/orders/assignable-staff');
    return response.data?.data ?? response.data ?? [];
  },

  // ── Assisted-sale credit claims (migration 152) ───────────────────────────
  // A DIRECT sale (staff keyed it in) has an immutable salesperson and rejects
  // all of these with a 409. Only assisted sales are claimable.

  /** Every claim on an order + the order's current credit state. */
  salesClaims: async (orderId: string) => {
    const response = await api.get(`/orders/${encodeURIComponent(orderId)}/claims`);
    return response.data?.data ?? response.data;
  },
  /** "This assisted sale was mine" — claims for the CALLER only. */
  claimSale: async (orderId: string, note?: string) => {
    const response = await api.post(`/orders/${encodeURIComponent(orderId)}/claims`, { note });
    return response.data?.data ?? response.data;
  },
  /** Take your own undecided claim back. */
  withdrawSaleClaim: async (orderId: string) => {
    const response = await api.delete(`/orders/${encodeURIComponent(orderId)}/claims/mine`);
    return response.data?.data ?? response.data;
  },
  /** Settle a dispute — needs `orders.approve` (owner / store manager). */
  decideSaleClaim: async (orderId: string, claimId: string, decision: 'approve' | 'reject', note?: string) => {
    const response = await api.post(
      `/orders/${encodeURIComponent(orderId)}/claims/${encodeURIComponent(claimId)}/decide`,
      { decision, note });
    return response.data?.data ?? response.data;
  },
  /** The manager's decision queue — contested first. */
  salesClaimQueue: async (params: { state?: string; limit?: number; offset?: number } = {}) => {
    const response = await api.get('/orders/sales-claims/queue', { params });
    return { items: (response.data?.items ?? []) as any[], total: Number(response.data?.total ?? 0) };
  },

  /** Open orders by owner. assignedTo='unassigned' for the nobody-owns-it queue. */
  assignmentQueue: async (params: { assignedTo?: string; limit?: number; offset?: number } = {}) => {
    const response = await api.get('/orders/assignment-queue', { params });
    return { items: (response.data?.items ?? []) as any[], total: Number(response.data?.total ?? 0) };
  },
};

export interface ErpExportConfig {
  website_channel_code: string;
  admin_channel_code: string;
  /** `compact` = SM9268 (the ERP template's style, default) · `as_is` = SM-9268. */
  order_number_style: 'compact' | 'as_is';
}
export interface ErpExportRunSummary {
  id: string;
  order_count: number;
  item_count: number;
  first_order: string | null;
  last_order: string | null;
  truncated: boolean;
  /** ERP-LINES-1: a copy that carried orders the ERP push already sent (the watermark did not move). */
  copy?: boolean;
}
export interface ErpExportRun extends ErpExportRunSummary {
  at: string;
  by: string;
  mode: 'since_last' | 'range';
  from: string | null;
  to: string;
  exclude_cancelled: boolean;
  file_name: string;
}
export interface ErpExportCounts {
  order_count: number;
  item_count: number;
  first_order_at: string | null;
  last_order_at: string | null;
  capped: boolean;
}
export interface ErpExportStatus {
  config: ErpExportConfig;
  watermark: string | null;
  last_run: ErpExportRun | null;
  runs: ErpExportRun[];
  pending: ErpExportCounts;
  first_order_at: string | null;
  max_orders: number;
  server_time: string;
}
export interface ErpExportRequest {
  mode: 'since_last' | 'range';
  from?: string;
  to?: string;
  excludeCancelled?: boolean;
  /** ERP-LINES-1: carry the orders the ERP order push already sent too (a copy; the watermark never moves). */
  includePushed?: boolean;
}
export interface ErpExportPreview extends ErpExportCounts {
  mode: 'since_last' | 'range';
  from: string | null;
  to: string;
  max_orders: number;
}

// Payments API
export const paymentsAPI = {
  verifyRazorpay: async (orderId: string, paymentId: string) => {
    const response = await api.post('/payments/razorpay/verify-admin', { orderId, paymentId });
    return response.data;
  },
  // Read-only re-check of an already-recorded Razorpay payment (status + amount)
  // straight from Razorpay — for orders in ANY payment_status, not just pending.
  auditRazorpay: async (orderId: string) => {
    const response = await api.post('/payments/razorpay/audit', { orderId });
    return response.data;
  },
  verifyUPI: async (orderId: string, upiPaymentId: string, notes?: string) => {
    const response = await api.post('/payments/upi/verify', { orderId, upiPaymentId, notes });
    return response.data;
  },
  // transactionId/method are optional (a genuine cash payment has no
  // reference id) — additive params; every existing 2-arg call site keeps
  // working unchanged.
  verifyManual: async (orderId: string, notes?: string, transactionId?: string, method?: string) => {
    const response = await api.post('/payments/manual/verify', { orderId, notes, transactionId, method });
    return response.data;
  },
  // Recovers a stuck Razorpay payment: identifier is the order id/order_id,
  // a checkout attempt id, or a Razorpay order_xxx id; transactionId is the
  // pay_xxx payment id, verified live against Razorpay before anything saves.
  markPaid: async (identifier: string, transactionId: string, notes?: string) => {
    const response = await api.post('/payments/mark-paid', { identifier, transactionId, notes });
    return response.data;
  },
};

// Upload API (tenant-specific, images optimized server-side)
/** Where a media file is shown (commerce MediaUsageView). `uses` lists the first places; a variation names its product. */
export interface MediaUsage {
  key: string;
  total: number;
  capped: boolean;
  brands: number;
  categories: number;
  banners: number;
  products: number;
  variations: number;
  uses: Array<{ kind: string; id: string; name: string }>;
}

export const uploadAPI = {
  listFiles: async () => {
    const response = await api.get('/upload/files');
    return Array.isArray(response.data) ? response.data : response.data?.data ?? [];
  },
  /** `force`: delete even though a brand, category, banner or product still shows the file (staff confirmed it). */
  deleteFile: async (key: string, force = false) => {
    await api.delete('/upload/files', { data: force ? { key, force: true } : { key } });
  },
  /** Where one file is shown, asked before it is deleted (GET /api/v2/commerce/media/usage). */
  usage: async (key: string): Promise<MediaUsage> => {
    const response = await api.get('/upload/usage', { params: { key } });
    const d = response.data?.total !== undefined ? response.data : response.data?.data;
    return {
      key: d?.key ?? key,
      total: Number(d?.total) || 0,
      capped: !!d?.capped,
      brands: Number(d?.brands) || 0,
      categories: Number(d?.categories) || 0,
      banners: Number(d?.banners) || 0,
      products: Number(d?.products) || 0,
      variations: Number(d?.variations) || 0,
      uses: Array.isArray(d?.uses) ? d.uses.map((u: any) => ({ kind: String(u?.kind ?? ''), id: String(u?.id ?? ''), name: String(u?.name ?? '') })) : [],
    };
  },
  optimizeAll: async () => {
    const response = await api.post('/upload/optimize-all');
    return response.data;
  },
  uploadSingle: async (file: File, folder?: string) => {
    const formData = new FormData();
    formData.append('image', file);
    if (folder) {
      formData.append('folder', folder);
    }
    const response = await api.post('/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  },
  uploadMultiple: async (files: File[], folder?: string) => {
    const formData = new FormData();
    files.forEach((file) => {
      // Use 'images' field name for both images and videos (backend accepts both)
      // The backend middleware accepts 'images' field for all file types
      formData.append('images', file);
    });
    if (folder) {
      formData.append('folder', folder);
    }
    const response = await api.post('/upload/multiple', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
    });
    return response.data;
  },
  delete: async (key: string) => {
    const response = await api.delete(`/upload/${encodeURIComponent(key)}`);
    return response.data;
  },
};

// Pages API
export const pagesAPI = {
  getAll: async () => {
    const response = await api.get('/pages/admin/all');
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/pages/admin/${id}`);
    return response.data;
  },
  create: async (pageData: any) => {
    const response = await api.post('/pages', pageData);
    return response.data;
  },
  update: async (id: string, pageData: any) => {
    const response = await api.put(`/pages/${id}`, pageData);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/pages/${id}`);
    return response.data;
  },
  getTemplates: async () => {
    const response = await api.get('/pages/templates');
    return response.data;
  },
  getBlockTypes: async () => {
    const response = await api.get('/pages/block-types');
    return response.data;
  },
  generateBlockContent: async (blockType: string, pageTitle?: string, pageDescription?: string, customPrompt?: string, existingData?: any) => {
    const response = await api.post('/pages/generate-block-content', {
      blockType,
      pageTitle,
      pageDescription,
      customPrompt,
      existingData,
    });
    return response.data;
  },
};

export const menusAPI = {
  list: async (params?: { active?: boolean; location?: string }) => {
    const response = await api.get('/menus', { params });
    return response.data?.data || response.data || [];
  },
  getByLocation: async (location: string) => {
    try {
      const response = await api.get(`/menus/location/${location}`);
      return response.data?.data || response.data || null;
    } catch {
      return null;
    }
  },
  create: async (data: any) => {
    const response = await api.post('/menus', data);
    return response.data?.data || response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/menus/${id}`, data);
    return response.data?.data || response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/menus/${id}`);
    return response.data;
  },
};

// ── Reviews API ──────────────────────────────────────────────────────────────
/**
 * Talks to the rebuilt reviews surface (backend/src/routes/reviews.ts).
 *
 * What the previous version got wrong, so it is not reintroduced:
 *   • `approve` called PUT /reviews/:id/approve — the route is POST, so every
 *     approval from the panel 404'd.
 *   • `create` posted multipart/form-data to a JSON endpoint.
 *   • `getProducts` pulled an unpaginated /products for a <select> of a
 *     44k-SKU catalog; product linking is a variation-level typeahead now.
 *   • `generateProfileImage` called a route that does not exist.
 *
 * Reads use `r.data?.data ?? r.data` because this axios instance UNWRAPS
 * `{success,data}` (COMMON_MISTAKES #30/#40) — never write `r.data.data` alone.
 */
export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'spam' | 'hidden';

export interface ReviewMedia {
  type: 'image' | 'video';
  url: string;
  thumb?: string;
  mime?: string;
  bytes?: number;
  duration?: number;
}

export interface AdminReview {
  id: string;
  product_id: string;
  variation_id?: string | null;
  product_name?: string;
  product_slug?: string;
  product_sku?: string;
  product_image?: string;
  variation_name?: string;
  rating: number;
  title?: string | null;
  review: string;
  description?: string | null;
  link?: string | null;
  customer_name: string;
  customer_email?: string | null;
  customer_email_masked?: string | null;
  customer_image?: string | null;
  has_customer_account?: boolean;
  /**
   * The signed-in customer who wrote it (a platform customer id, the one /customers/:id opens).
   * Null for a guest, imported or staff-added review. Only staff with content.manage receive it
   * (reviews `ReviewManagerView`); the content.read view carries `has_customer_account` alone.
   */
  customer_id?: string | null;
  media: ReviewMedia[];
  media_count: number;
  images?: string[];
  status: ReviewStatus;
  moderation_reason?: string | null;
  moderated_at?: string | null;
  auto_flags?: string[];
  source?: string;
  is_verified: boolean;
  is_featured: boolean;
  helpful_count: number;
  not_helpful_count: number;
  reported_count: number;
  reply_body?: string | null;
  reply_by?: string | null;
  reply_at?: string | null;
  reply_published?: boolean;
  /** What the review is about: a product of this store, the store itself, or an outside site's product. */
  kind?: 'product' | 'store' | 'subject';
  created_at: string;
  updated_at?: string;
}

export interface ReviewListParams {
  status?: string;
  /** `product`, `store` or `subject`; omitted is every kind. */
  kind?: string;
  rating?: string;
  productId?: string;
  search?: string;
  source?: string;
  hasMedia?: boolean;
  hasVideo?: boolean;
  verified?: boolean;
  featured?: boolean;
  reported?: boolean;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

export interface ReviewCounts {
  pending: number; approved: number; rejected: number; spam: number; hidden: number;
  reported: number; with_media: number; total: number; avg_rating: number;
  /** Reviews of the store itself, every status. */
  store?: number;
}

const rows = <T = any>(r: any): T[] => {
  const d = r?.data?.data ?? r?.data;
  return Array.isArray(d) ? d : [];
};

export const reviewsAPI = {
  /** Moderation queue — returns rows AND an accurate total for real pagination. */
  list: async (params: ReviewListParams = {}): Promise<{ rows: AdminReview[]; total: number }> => {
    const r = await api.get('/reviews/admin', { params });
    return { rows: rows<AdminReview>(r), total: Number(r.data?.total ?? r.data?.pagination?.total ?? 0) };
  },

  counts: async (): Promise<ReviewCounts> => {
    const r = await api.get('/reviews/admin/counts');
    return (r.data?.data ?? r.data ?? {}) as ReviewCounts;
  },

  getById: async (id: string): Promise<AdminReview> => {
    const r = await api.get(`/reviews/${id}`);
    return (r.data?.data ?? r.data) as AdminReview;
  },

  reports: async (id: string) => {
    const r = await api.get(`/reviews/admin/${id}/reports`);
    return rows(r);
  },

  /** Admin-authored review (seeding / testimonials / migrating a platform). */
  create: async (data: Record<string, any>): Promise<AdminReview> => {
    const r = await api.post('/reviews/admin', data);
    return (r.data?.data ?? r.data) as AdminReview;
  },

  update: async (id: string, data: Record<string, any>): Promise<AdminReview> => {
    const r = await api.put(`/reviews/${id}`, data);
    return (r.data?.data ?? r.data) as AdminReview;
  },

  delete: async (id: string) => (await api.delete(`/reviews/${id}`)).data,

  /** Bulk moderation — the queue's primary action. One request for N reviews. */
  moderate: async (ids: string[], status: ReviewStatus, reason?: string) => {
    const r = await api.post('/reviews/admin/moderate', { ids, status, reason });
    return r.data;
  },

  feature: async (ids: string[], featured: boolean) =>
    (await api.post('/reviews/admin/feature', { ids, featured })).data,

  bulkDelete: async (ids: string[]) =>
    (await api.post('/reviews/admin/bulk-delete', { ids })).data,

  reply: async (id: string, body: string | null, published = true) =>
    (await api.post(`/reviews/${id}/reply`, { body, published })).data,

  resolveReports: async (id: string, status: 'reviewed' | 'dismissed' = 'reviewed') =>
    (await api.post(`/reviews/admin/${id}/resolve-reports`, { status })).data,

  /** Server-side import: ONE request for the whole file, with per-row results. */
  import: async (importRows: Record<string, any>[]) => {
    const r = await api.post('/reviews/admin/import', { rows: importRows });
    return (r.data?.data ?? r.data) as {
      imported: number; failed: number; errors: Array<{ row: number; reason: string }>;
    };
  },

  /** Full CSV export honouring the current filters — not just the visible page. */
  exportCsv: async (params: ReviewListParams = {}) => {
    const r = await api.get('/reviews/admin/export', { params, responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([r.data as any], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `reviews-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  /** Upload one review image or video; returns the stored asset descriptor. */
  uploadMedia: async (file: File): Promise<ReviewMedia> => {
    const fd = new FormData();
    fd.append('file', file);
    const r = await api.post('/reviews/upload', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return (r.data?.data ?? r.data) as ReviewMedia;
  },
};

// ─── Product Q&A ─────────────────────────────────────────────────────────────
// Backend: routes/productQuestions.ts (module `product_qa`). Reading the inbox
// needs content.read, acting needs content.manage, deleting content.delete.

export type QuestionStatus = 'pending' | 'published' | 'rejected';

export interface AdminQuestion {
  id: string;
  product_id: string;
  variation_id?: string | null;
  customer_id?: string | null;
  asker_name: string;
  asker_email?: string | null;
  question: string;
  answer?: string | null;
  answered_by?: string | null;
  answered_at?: string | null;
  status: QuestionStatus;
  is_published: boolean;
  auto_flags?: string[];
  helpful_count: number;
  verified_buyer?: boolean;
  product_name?: string;
  product_slug?: string;
  variation_name?: string | null;
  variation_sku?: string | null;
  created_at: string;
}

export interface QuestionCounts {
  total: number; pending: number; published: number; rejected: number; unanswered: number;
  /** When the longest-waiting unanswered question was asked (the whole inbox, not one page). */
  oldest_unanswered_at?: string | null;
}

export interface QuestionListParams {
  status?: QuestionStatus;
  product_id?: string;
  unanswered?: boolean;
  limit?: number;
  offset?: number;
}

export const productQuestionsAPI = {
  /** Moderation inbox — rows + an accurate total for real pagination. */
  list: async (params: QuestionListParams = {}): Promise<{ rows: AdminQuestion[]; total: number }> => {
    const r = await api.get('/product-questions/admin', {
      // The API reads `unanswered=true` as a string flag; sending false would
      // still be truthy server-side, so omit it entirely when off.
      params: { ...params, unanswered: params.unanswered ? 'true' : undefined },
    });
    return { rows: rows<AdminQuestion>(r), total: Number(r.data?.total ?? 0) };
  },

  counts: async (): Promise<QuestionCounts> => {
    const r = await api.get('/product-questions/admin/counts');
    return (r.data?.data ?? r.data ?? {}) as QuestionCounts;
  },

  /** Answer publishes by default — answering IS the moderation act. */
  answer: async (id: string, answer: string, opts: { answeredBy?: string; publish?: boolean } = {}) =>
    (await api.post(`/product-questions/${id}/answer`, {
      answer, answered_by: opts.answeredBy, publish: opts.publish !== false,
    })).data,

  publish: async (id: string, published = true) =>
    (await api.put(`/product-questions/${id}/publish`, { published })).data,

  reject: async (id: string) => (await api.put(`/product-questions/${id}/reject`, {})).data,

  /** Bulk moderation: one request for N questions. */
  bulk: async (ids: string[], action: 'publish' | 'reject' | 'pending' | 'delete') =>
    (await api.post('/product-questions/admin/bulk', { ids, action })).data,

  delete: async (id: string) => (await api.delete(`/product-questions/${id}`)).data,
};

// ─── Wishlist (merchandising) ────────────────────────────────────────────────
// Backend: routes/wishlist.ts /admin/* (module `wishlist`, permission reports.read).
// A wishlist is the CUSTOMER's own list — the panel reads demand, it never edits
// someone's saved items.

export interface WishlistSummary {
  saves: number; customers: number; products: number; skus: number;
  saves_7d: number; saves_30d: number; out_of_stock_saves: number;
}

export interface WishlistDemandRow {
  product_id: string;
  variation_id: string | null;
  name: string;
  sku: string | null;
  image?: string | null;
  stock: number;
  selling_price: number | null;
  mrp: number | null;
  product_name: string;
  product_slug: string;
  wish_count: number;
  customers: number;
  first_added: string;
  last_added: string;
}

export interface WishlistSaverRow {
  customer_id: string;
  items: number;
  products: number;
  saved_value: number;
  out_of_stock: number;
  first_added: string;
  last_added: string;
  /** Attached only when the caller ALSO holds customers.read — see the route. */
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface WishlistDemandParams {
  grain?: 'sku' | 'product';
  stock?: 'all' | 'out' | 'low' | 'in';
  days?: number;
  search?: string;
  limit?: number;
  offset?: number;
}

export const wishlistAdminAPI = {
  summary: async (): Promise<WishlistSummary> => {
    const r = await api.get('/wishlist/admin/summary');
    return (r.data?.data ?? r.data ?? {}) as WishlistSummary;
  },

  demand: async (params: WishlistDemandParams = {}): Promise<{ rows: WishlistDemandRow[]; total: number }> => {
    const r = await api.get('/wishlist/admin/demand', { params });
    return { rows: rows<WishlistDemandRow>(r), total: Number(r.data?.total ?? 0) };
  },

  savers: async (limit = 25): Promise<WishlistSaverRow[]> => {
    const r = await api.get('/wishlist/admin/customers', { params: { limit } });
    return rows<WishlistSaverRow>(r);
  },

  /** The CURRENT filter as CSV — a restock or win-back list, not just this page. */
  exportCsv: async (params: WishlistDemandParams = {}) => {
    const r = await api.get('/wishlist/admin/export', { params, responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([r.data as any], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `wishlist-demand-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },
};

// Shipping API
/** Truthful config state for one courier account. */
export interface ShippingProviderStatus {
  provider: string;
  label: string;
  configured: boolean;
  source: 'store' | 'platform' | 'env' | 'none';
  account_name: string | null;
  missing: string[];
  applies_markup: boolean;
  bills_wallet: boolean;
  details: Record<string, string | undefined>;
}

/** The store's Growcord Ship connection, as the credentials read carries it (MENU-1 shipments). */
export interface GrowcordShipConnection {
  isEnabled: boolean;
  keySet: boolean;
  keyPrefix: string;
  shipperCode: string;
  enabledAt: string;
}

const growcordShipOf = (g: any): GrowcordShipConnection | null => (g && typeof g === 'object'
  ? {
    isEnabled: !!(g.isEnabled ?? g.is_enabled),
    keySet: !!(g.keySet ?? g.key_set),
    keyPrefix: String(g.keyPrefix ?? g.key_prefix ?? ''),
    shipperCode: String(g.shipperCode ?? g.shipper_code ?? ''),
    enabledAt: String(g.enabledAt ?? g.enabled_at ?? ''),
  }
  : null);

/**
 * One box of a parcel that travels as several boxes (GS-FEAT-1 F1): its weight packed (kg) and its sides (cm), or a
 * box of the store's list (`packageBoxId`, whose sides and own weight the server takes).
 */
export interface ParcelBox { packageBoxId?: string; weight: number; length?: number; breadth?: number; height?: number }

/**
 * Several boxes go as one parcel only on a provider whose own API books them (GS-BOXES-1, owner 2 Dec 2026): the
 * server says which (`takesSeveralBoxes` on GET /shipping/providers) and refuses any other in these words (ship
 * carriers::ONE_BOX_REASON through provider::refuse_boxes_on), so the window says the same before sending.
 */
export const ONE_BOX_REASON = 'Takes one box per waybill: book each box as its own parcel.';
export const oneBoxRefusal = (providerName: string) => `${providerName}: ${ONE_BOX_REASON}`;

/**
 * Whether `provider` books several boxes as one parcel: the server's own word for it. A server from before GS-BOXES-1
 * does not send the field; it let only Growcord Ship take boxes, so that is what its silence means.
 */
export const takesSeveralBoxes = (provider?: { id?: string; takesSeveralBoxes?: boolean } | null) =>
  provider?.takesSeveralBoxes ?? provider?.id === 'growcord_ship';

/** What a person should know of cash on delivery on several boxes: collected once, with box 1 (each box's label says so). */
export const BOXES_COD_NOTE = 'On cash on delivery the courier collects the amount once, with box 1; the other boxes carry no amount.';

/** The boxes as the rates query takes them: the list as JSON text, in the booking's own field names. */
export const boxesQuery = (boxes: ParcelBox[]): string => JSON.stringify(boxes.map((b) => ({
  ...(b.packageBoxId ? { package_box_id: b.packageBoxId } : {}),
  weight: b.weight,
  ...(b.length ? { length: b.length } : {}),
  ...(b.breadth ? { breadth: b.breadth } : {}),
  ...(b.height ? { height: b.height } : {}),
})));

export const shippingAPI = {
  /** The couriers whose tracking Growcord can read for this store. */
  trackedCouriers: async (): Promise<Array<{ code: string; name: string }>> => {
    const response = await api.get('/shipping/tracked-couriers');
    const list = response.data?.couriers;
    if (!Array.isArray(list)) throw new Error('Invalid courier list.');
    return list;
  },
  /** Which carriers are actually configured, and whose account is in effect. */
  getProviderStatus: async (): Promise<ShippingProviderStatus[]> => {
    const response = await api.get('/shipping/providers/status');
    const raw = response.data;
    return Array.isArray(raw) ? raw : (Array.isArray(raw?.data) ? raw.data : []);
  },
  /** Live credential check against the carrier. */
  testConnection: async (provider: string): Promise<{ ok: boolean; message: string; source?: string }> => {
    const response = await api.post(`/shipping/${provider}/test-connection`);
    const raw = response.data;
    return raw?.data ?? raw ?? { ok: false, message: 'No response' };
  },
  /**
   * Issue the AWB for a Shiprocket order that was created but never dispatched
   * (empty carrier wallet, courier outage). Re-running the full booking would
   * create a SECOND order at Shiprocket — this finishes the existing one.
   */
  assignAwb: async (shipmentId: string, courierId?: number): Promise<{ awbCode?: string; courierName?: string }> => {
    const response = await api.post('/shipping/shiprocket/assign-awb', { shipmentId, courierId });
    const raw = response.data;
    return raw?.data ?? raw ?? {};
  },
  /** The store's own courier credentials (secrets never returned). */
  getProviderCredentials: async (): Promise<{
    shiprocket: { isEnabled: boolean; email: string; apiUrl: string; pickupLocation: string; channelId: string; passwordSet: boolean; webhookTokenSet: boolean; requireSignedWebhook: boolean };
    delhivery: { isEnabled: boolean; apiUrl: string; apiTokenSet: boolean };
    /** Growcord Ship, the one aggregator: on, the shipper it books as, the key's prefix (never the key). */
    growcordShip?: GrowcordShipConnection | null;
    slug?: string | null;
  }> => {
    const response = await api.get('/shipping/providers/credentials');
    const raw = response.data;
    const d = raw?.data ?? raw;
    return d && typeof d === 'object' ? { ...d, growcordShip: growcordShipOf(d.growcordShip ?? d.growcord_ship) } : d;
  },
  /**
   * Switch Growcord Ship on for this store: it becomes a shipper of Growcord Ship and gets its own
   * key, shown ONCE in the answer (`apiKey`). Parcels then book through Growcord Ship with no markup on top.
   */
  enableGrowcordShip: async (): Promise<{ shipper?: { id?: string; code?: string; name?: string; status?: string }; apiKey?: string; keyPrefix?: string; warning?: string; nextSteps?: string[] }> => {
    const response = await api.post('/shipping/providers/growcord_ship/enable');
    const raw = response.data;
    const d = raw?.data ?? raw ?? {};
    return {
      shipper: d.shipper ?? undefined,
      apiKey: d.apiKey ?? d.api_key,
      keyPrefix: d.keyPrefix ?? d.key_prefix,
      warning: d.warning,
      nextSteps: Array.isArray(d.nextSteps ?? d.next_steps) ? (d.nextSteps ?? d.next_steps) : [],
    };
  },
  /** Stop offering Growcord Ship for new shipments; parcels already booked keep moving and tracking. */
  disableGrowcordShip: async () => {
    const response = await api.post('/shipping/providers/growcord_ship/disable');
    return response.data?.data ?? response.data;
  },
  /** Save the store's own courier credentials. Blank secret = keep existing. */
  saveProviderCredentials: async (data: {
    shiprocket?: { isEnabled?: boolean; email?: string; password?: string; apiUrl?: string; pickupLocation?: string; channelId?: string; requireSignedWebhook?: boolean };
    delhivery?: { isEnabled?: boolean; apiToken?: string; apiUrl?: string };
  }) => {
    const response = await api.put('/shipping/providers/credentials', data);
    return response.data?.data ?? response.data;
  },
  /**
   * Generate (or rotate) the Shiprocket webhook secret. The full token is returned
   * ONCE — show it, let the owner copy it into Shiprocket, then it's only "set".
   */
  generateWebhookSecret: async (): Promise<{ webhookToken: string }> => {
    const response = await api.post('/shipping/providers/shiprocket/webhook-secret');
    return response.data?.data ?? response.data;
  },
  /** Shiprocket sales channels — orders are filed under one of these. */
  getShiprocketChannels: async (): Promise<{
    configured: boolean;
    selected: string | null;
    selected_valid: boolean | null;
    channels: Array<{ id: string; name: string; type?: string; status?: string }>;
    message?: string;
  }> => {
    const response = await api.get('/shipping/shiprocket/channels');
    const raw = response.data;
    const d = raw?.data ?? raw;
    return {
      configured: !!d?.configured,
      selected: d?.selected ?? null,
      selected_valid: d?.selected_valid ?? null,
      channels: Array.isArray(d?.channels) ? d.channels : [],
      message: d?.message,
    };
  },
  /** Pickup locations registered on the carrier account, for warehouse mapping. */
  getPickupLocations: async (provider: string): Promise<{
    configured: boolean; supported: boolean; source?: string;
    locations: Array<{ code: string; name: string; address?: string; city?: string; state?: string; pincode?: string; phone?: string }>;
    message?: string;
  }> => {
    const response = await api.get(`/shipping/${provider}/pickup-locations`);
    const raw = response.data;
    const d = raw?.data ?? raw;
    return {
      configured: !!d?.configured,
      supported: d?.supported !== false,
      source: d?.source,
      locations: Array.isArray(d?.locations) ? d.locations : [],
      message: d?.message,
    };
  },
  createShipment: async (orderId: string, options?: {
    warehouseId?: string;
    shippingProvider?: 'shiprocket' | 'delhivery' | 'manual' | 'growcord_ship';
    /** Growcord Ship's offer id (or Shiprocket's courier id) the booking takes; none = the provider chooses. */
    courierCode?: string;
    /** The parcel: weight in kg, sides in cm. */
    dimensions?: { weight: number; length: number; breadth: number; height: number };
    trackingId?: string;
    carrierName?: string;
    trackingUrl?: string;
    storeId?: string;
  }) => {
    // Clean up the payload - remove undefined/null/empty string values
    const payload: any = { orderId };
    if (options) {
      Object.keys(options).forEach(key => {
        const value = (options as any)[key];
        if (value !== undefined && value !== null && value !== '') {
          payload[key] = value;
        }
      });
    }
    const response = await api.post('/shipping/create-shipment', payload);
    return response.data;
  },
  checkServiceability: async (pincode: string, weight?: number, cod?: boolean) => {
    const response = await api.post('/shipping/shiprocket/check-serviceability', {
      pincode,
      weight,
      cod,
    });
    return response.data;
  },
  trackShipment: async (trackingId: string, provider?: 'shiprocket' | 'delhivery') => {
    const response = await api.get(`/shipping/track/${trackingId}${provider ? `?provider=${provider}` : ''}`);
    return response.data;
  },
  getProviders: async () => {
    const response = await api.get('/shipping/providers');
    return response.data;
  },
  getWarehouses: async () => {
    const response = await api.get('/shipping/warehouses');
    return response.data;
  },
  /** Every courier offer of `provider` for this order (Shiprocket, or Growcord Ship's own courier network). */
  getCourierRates: async (
    orderId: string,
    warehouseId?: string,
    options?: { weight?: number; length?: number; breadth?: number; height?: number; boxes?: ParcelBox[] },
    provider: 'shiprocket' | 'growcord_ship' = 'shiprocket'
  ) => {
    const params = new URLSearchParams({ orderId });
    if (warehouseId) {
      const warehouseIdStr = typeof warehouseId === 'object'
        ? (warehouseId as any)?._id || String(warehouseId)
        : String(warehouseId);
      if (warehouseIdStr && warehouseIdStr !== 'undefined' && warehouseIdStr !== '[object Object]') {
        params.append('warehouseId', warehouseIdStr);
      }
    }
    if (options?.weight && options.weight > 0) params.append('weight', String(options.weight));
    if (options?.length && options.length > 0) params.append('length', String(options.length));
    if (options?.breadth && options.breadth > 0) params.append('breadth', String(options.breadth));
    if (options?.height && options.height > 0) params.append('height', String(options.height));
    // Two boxes or more are priced together (GS-FEAT-1 F1; GS-BOXES-1: on any provider whose API books them, the
    // server refusing the rest in words); one box stays the plain weight and sides.
    if (options?.boxes && options.boxes.length > 1) params.append('boxes', boxesQuery(options.boxes));
    const response = await api.get(`/shipping/${provider}/rates?${params.toString()}`);
    return response.data;
  },
  getDelhiveryRates: async (
    orderId: string,
    warehouseId?: string,
    serviceType?: 'express' | 'surface',
    options?: { weight?: number; length?: number; breadth?: number; height?: number; boxes?: ParcelBox[] }
  ) => {
    const params = new URLSearchParams({ orderId });
    if (warehouseId) {
      const warehouseIdStr = typeof warehouseId === 'object'
        ? (warehouseId as any)?._id || String(warehouseId)
        : String(warehouseId);
      if (warehouseIdStr && warehouseIdStr !== 'undefined' && warehouseIdStr !== '[object Object]') {
        params.append('warehouseId', warehouseIdStr);
      }
    }
    if (serviceType) params.append('serviceType', serviceType);
    if (options?.weight && options.weight > 0) params.append('weight', String(options.weight));
    if (options?.length && options.length > 0) params.append('length', String(options.length));
    if (options?.breadth && options.breadth > 0) params.append('breadth', String(options.breadth));
    if (options?.height && options.height > 0) params.append('height', String(options.height));
    // GS-BOXES-1: the store's own Delhivery prices several boxes box by box (its MPS), as Growcord Ship does.
    if (options?.boxes && options.boxes.length > 1) params.append('boxes', boxesQuery(options.boxes));
    const response = await api.get(`/shipping/delhivery/rates?${params.toString()}`);
    return response.data;
  },
};

// Shipments API
export const shipmentsAPI = {
  getAll: async (params?: {
    status?: string;
    tab?: string;
    warehouseId?: string;
    shippingProvider?: 'shiprocket' | 'delhivery' | 'manual' | 'growcord_ship';
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
    courierName?: string;
    /** Text search over the board: AWB, order number, customer name or phone. */
    q?: string;
    /** `due`: only the open failed deliveries not followed up yet (TICKET-DESK-24 R3; the status counts ignore it). */
    followUp?: 'due';
  }) => {
    const response = await api.get('/shipments', { params });
    return response.data;
  },
  getPendingOrders: async (params?: { page?: number; limit?: number }) => {
    const response = await api.get('/shipments/pending-orders', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/shipments/${id}`);
    return response.data;
  },
  /** One order's parcels as ship reads them: shipping charge, COD to collect, courier, warehouse. */
  byOrder: async (orderId: string) => {
    const response = await api.get(`/shipments/order/${orderId}`);
    return response.data;
  },
  /**
   * States or corrects a parcel's shipping charge (a manual parcel, or one booked with no quote) with the
   * reason; the server keeps every change in the parcel's charge history. Answers the shipment.
   */
  setCharge: async (id: string, amountRupees: number, reason: string) => {
    const response = await api.post(`/shipments/${id}/charge`, { amount: amountRupees, reason });
    return response.data;
  },
  create: async (data: {
    orderIds: string[];
    warehouseId: string;
    shippingProvider: 'shiprocket' | 'delhivery' | 'manual' | 'growcord_ship';
    /** What was paid to the carrier for a manual parcel (rupees; required for manual, 0 when free). */
    manualShippingCharge?: number;
    notes?: string;
    weight?: number;
    length?: number;
    breadth?: number;
    height?: number;
    /** Shiprocket's courier id, or Growcord Ship's offer id the booking names. */
    courierCompanyId?: number | string;
    delhiveryServiceType?: 'express' | 'surface';
    manualTrackingId?: string;
    manualCarrierName?: string;
    manualTrackingUrl?: string;
    /** Growcord Ship: a waybill its courier already issued for this order, taken over instead of a new booking. */
    existingAwb?: string;
    /** The box picked for the parcel (the store's box list); kept on the shipment. */
    packageBoxId?: string;
    /** The parcel's e-way bill number (12 digits); none = the one the order holds (GS-FEAT-1 F3). */
    ewaybillNumber?: string;
    /** Two to thirty boxes travelling as one parcel (GS-FEAT-1 F1); the single weight and sides are then not used. */
    boxes?: ParcelBox[];
  }) => {
    // A server without the box field (before lane GS-FIX-5) refuses the whole request as an unknown field, before
    // anything is booked: the same booking is sent again without the box, as the board's search falls back. Nothing
    // else is ever left out: a typed e-way bill number is never dropped (a server without it refuses in its own words).
    const optional: Record<string, 'packageBoxId'> = { package_box_id: 'packageBoxId' };
    let body: typeof data = data;
    for (let tries = 0; ; tries += 1) {
      try {
        const response = await api.post('/shipments', body);
        return response.data;
      } catch (e: any) {
        const d = e?.response?.data;
        const field = String(d?.details?.field ?? '').split('.').pop() ?? '';
        const key = optional[field];
        if (tries < 2 && key && body[key] && e?.response?.status === 400 && d?.code === 'resource.unknown_field') {
          const { [key]: _gone, ...rest } = body;
          body = rest as typeof data;
          continue;
        }
        throw e;
      }
    }
  },
  /**
   * Corrects a parcel's own facts (PATCH /ship/shipments/{id}): for a parcel entered by hand its tracking number
   * (`awb`), carrier (`courierName`) and tracking link. Only the fields given change; the status moves through
   * updateStatus. Answers the shipment.
   */
  update: async (id: string, data: {
    awb?: string;
    courierName?: string;
    trackingUrl?: string;
    notes?: string;
  }) => {
    const response = await api.patch(`/shipments/${id}`, data);
    return response.data;
  },
  addOrders: async (id: string, orderIds: string[]) => {
    const response = await api.post(`/shipments/${id}/add-orders`, { orderIds });
    return response.data;
  },
  schedulePickup: async (id: string, data: {
    scheduledDate: string;
    pickupTimeSlot?: string;
    notes?: string;
  }) => {
    const response = await api.post(`/shipments/${id}/schedule-pickup`, data);
    return response.data;
  },
  /**
   * Cancels the pickup booked for a parcel (GS-FEAT-1 F2), with the reason (3 characters or more). Answers whether the
   * courier was told (`courierTold`: api, phone or not_needed) and its words (`courierMessage`); refused when the
   * courier has the parcel already or nothing is booked.
   */
  cancelPickup: async (id: string, reason: string) => {
    const response = await api.post(`/shipments/${id}/pickup-cancel`, { reason });
    return response.data;
  },
  /** Moves a parcel's pickup to another day or slot: the old visit cancelled and the new one asked in one step. */
  movePickup: async (id: string, data: { scheduledDate: string; pickupTimeSlot?: string; notes?: string; reason?: string }) => {
    const response = await api.post(`/shipments/${id}/pickup-move`, data);
    return response.data;
  },
  /**
   * One request for the whole selection — the backend groups by provider +
   * warehouse and books ONE carrier pickup per group (one pickup token covering
   * every shipment in it). Response: `{ scheduled[], failed[], groups, scheduledDate }`.
   */
  schedulePickupBulk: async (shipmentIds: string[], data: {
    scheduledDate: string;
    pickupTimeSlot?: string;
    notes?: string;
  }) => {
    const response = await api.post('/shipments/schedule-pickup-bulk', { shipmentIds, ...data });
    return response.data;
  },
  /**
   * The store's next pickup day and slot (PICKUP-ALL-1 FU2; WMS GET /floor/pickups/next, NextPickupView): today while
   * the store's same day cut-off has not passed and today is a pickup day, else its next pickup day, by its own pickup
   * days and holidays. The rule lives in the WMS only; `slot` is the slot's words ("03:00 PM - 06:00 PM"), absent when
   * the store lists none.
   */
  nextPickup: async (params: { courier?: string; date?: string } = {}): Promise<{
    date?: string | null;
    slot?: string | null;
    slot_label?: string | null;
    after_cutoff?: boolean | null;
  } | null> => {
    const response = await api.get('/wms/floor/pickups/next', { params });
    return response.data?.data ?? response.data ?? null;
  },
  generateAWB: async (id: string) => {
    const response = await api.post(`/shipments/${id}/generate-awb`);
    return response.data;
  },
  /**
   * Cancels a parcel at its courier and books it again with the same courier at
   * the due amount; on a parcel left at "needs booking" it books it again. Answers
   * `{ state: 'replaced' | 'needs_booking', message, reprint, pickup, ... }`. A
   * refusal (picked up, the courier said no) throws with nothing changed.
   */
  codRebook: async (id: string, note?: string) => {
    const response = await api.post(`/shipments/${id}/cod-rebook`, { note: note || undefined });
    return response.data;
  },
  updateStatus: async (id: string, status: string, notes?: string) => {
    const response = await api.put(`/shipments/${id}/status`, { status, notes });
    return response.data;
  },
  fetchStatusUpdates: async () => {
    const response = await api.post('/shipments/fetch-status-updates');
    return response.data;
  },
  reconcile: async (provider: 'shiprocket' | 'delhivery', days?: number) => {
    const response = await api.post('/shipments/reconcile', { provider, days });
    return response.data;
  },
  attachAwb: async (orderId: string, awb: string, provider: 'shiprocket' | 'delhivery') => {
    const response = await api.post('/shipments/attach-awb', { orderId, awb, provider });
    return response.data;
  },
  ndrReattempt: async (id: string) => {
    const response = await api.post(`/shipments/${id}/ndr-reattempt`);
    return response.data;
  },
  ndrUpdatePhone: async (id: string, phone: string) => {
    const response = await api.post(`/shipments/${id}/ndr-update-phone`, { phone });
    return response.data;
  },
  ndrRequestRto: async (id: string, remarks?: string) => {
    const response = await api.post(`/shipments/${id}/ndr-request-rto`, { remarks });
    return response.data;
  },
  /** A failed delivery: the corrected address the courier should deliver to. Answers `{ carrierNotified, carrierAction }`. */
  ndrChangeAddress: async (id: string, address: {
    name?: string;
    line1: string;
    line2?: string;
    landmark?: string;
    city: string;
    state: string;
    pincode: string;
  }) => {
    const response = await api.post(`/shipments/${id}/ndr-change-address`, { address });
    return response.data;
  },
  /** A failed delivery: deliver on this day (`YYYY-MM-DD`). Answers `{ carrierNotified, carrierAction }`. */
  ndrReschedule: async (id: string, date: string, remarks?: string) => {
    const response = await api.post(`/shipments/${id}/ndr-reschedule`, { date, remarks: remarks || undefined });
    return response.data;
  },
  downloadLabel: async (id: string, pdfSize: '4R' | 'A4' = '4R') => {
    try {
      const response = await api.get(`/shipments/${id}/download-label`, {
        params: { pdf_size: pdfSize },
        responseType: 'blob',
        headers: { 'Accept': 'application/pdf' },
      });
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const contentDisposition = response.headers['content-disposition'];
      const filename = contentDisposition
        ? contentDisposition.split('filename=')[1]?.replace(/"/g, '') || `label-${id}-${pdfSize}.pdf`
        : `label-${id}-${pdfSize}.pdf`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      console.error('Download label error:', error);
      throw error;
    }
  },
  downloadPickupReceipt: async (id: string) => {
    try {
      const response = await api.get(`/shipments/${id}/download-pickup-receipt`, {
        responseType: 'blob',
        headers: { 'Accept': 'application/pdf' },
      });
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const contentDisposition = response.headers['content-disposition'];
      const filename = contentDisposition
        ? contentDisposition.split('filename=')[1]?.replace(/"/g, '') || `pickup-receipt-${id}.pdf`
        : `pickup-receipt-${id}.pdf`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      console.error('Download pickup receipt error:', error);
      throw error;
    }
  },
  /**
   * Bulk documents: ONE PDF per natural group (Shiprocket renders all requested
   * labels into one file; a manifest is one handover sheet per courier). The
   * server returns base64 documents in JSON; each is saved as its own file.
   */
  downloadDocumentsBulk: async (kind: 'labels' | 'manifests', shipmentIds: string[], pdfSize: '4R' | 'A4' = '4R') => {
    const res: any = await api.post(`/shipments/documents/${kind}`, { shipmentIds, pdfSize });
    const data = res?.documents !== undefined || res?.document !== undefined ? res : (res?.data ?? {});
    // One merged file (owner 26 Nov 2026: one PDF for many parcels) may come as `document`, else the list as before.
    const documents: Array<{ filename: string; contentBase64: string; shipmentNumbers: string[]; courier?: string | null }> =
      Array.isArray(data?.documents) ? data.documents : data?.document ? [data.document] : [];
    for (const d of documents) {
      const bin = atob(d.contentBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', d.filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    }
    // The parcels left out of the file (the merge's sidecar list), with why.
    const failed = ((data?.failed ?? data?.missing ?? []) as any[]).map((f) => ({
      shipmentId: String(f?.shipmentId ?? f?.shipment_id ?? ''),
      shipmentNumber: f?.shipmentNumber ?? f?.shipment_number ?? undefined,
      message: String(f?.message ?? f?.reason ?? 'not included'),
    }));
    return { documents, failed, groups: data?.groups ?? documents.length };
  },
  downloadManifest: async (id: string) => {
    try {
      const response = await api.get(`/shipments/${id}/download-manifest`, {
        responseType: 'blob',
        headers: { 'Accept': 'application/pdf' },
      });
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const contentDisposition = response.headers['content-disposition'];
      const filename = contentDisposition
        ? contentDisposition.split('filename=')[1]?.replace(/"/g, '') || `manifest-${id}.pdf`
        : `manifest-${id}.pdf`;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      console.error('Download manifest error:', error);
      throw error;
    }
  },
  syncStatusAll: async () => {
    const response = await api.post('/shipments/fetch-status-updates');
    return response.data;
  },
};

// Warehouses API
export const warehousesAPI = {
  getAll: async () => {
    const response = await api.get('/warehouses');
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/warehouses/${id}`);
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/warehouses', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/warehouses/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/warehouses/${id}`);
    return response.data;
  },
  linkStores: async (id: string, storeIndices: number[]) => {
    const response = await api.post(`/warehouses/${id}/link-stores`, { storeIndices });
    return response.data;
  },
  createFromStore: async (storeIndex: number, options?: { code?: string; contact?: { name?: string; phone?: string; email?: string } }) => {
    const response = await api.post('/warehouses/create-from-store', {
      storeIndex,
      ...options,
    });
    return response.data;
  },
  syncWithStore: async (id: string, options?: { storeIndex?: number; syncAddress?: boolean; syncContact?: boolean }) => {
    const response = await api.post(`/warehouses/${id}/sync-with-store`, options || {});
    return response.data;
  },
};

export const couponsAPI = {
  getAll: async (params?: { limit?: number; offset?: number }) => {
    // Admin route - get all coupons (including inactive); v2 pages it (at most 200 a call)
    const response = await api.get('/coupons/admin', { params });
    return response.data;
  },
  /** What each code brought in: orders (not cancelled), shoppers, sales, last use. `days` = only the last N days. */
  usage: async (days?: number) => {
    const response = await api.get('/coupons/usage', { params: days ? { days } : undefined });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/coupons/${id}`);
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/coupons', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/coupons/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/coupons/${id}`);
    return response.data;
  },
};

export const smsTemplatesAPI = {
  list: async (channel: 'sms' | 'whatsapp' = 'sms') => {
    const response = await api.get('/sms-templates', { params: { channel } });
    return response.data;
  },
  catalog: async () => {
    const response = await api.get('/sms-templates/catalog');
    return response.data;
  },
  update: async (
    event: string,
    data: {
      content: string;
      templateId?: string;
      isEnabled?: boolean;
      variablesHint?: string[];
      channel?: 'sms' | 'whatsapp';
    }
  ) => {
    const response = await api.put(`/sms-templates/${event}`, data);
    return response.data;
  },
  /** Live approval status per event, fetched directly from the WhatsApp platform. */
  whatsappLiveStatus: async (refresh = false) => {
    const response = await api.get('/sms-templates/whatsapp/live-status', { params: refresh ? { refresh: 'true' } : {} });
    return response.data;
  },
  /** Submit notification templates that are not yet approved to Meta (idempotent). */
  whatsappSubmitTemplates: async (events?: string[]) => {
    const response = await api.post('/sms-templates/whatsapp/submit-templates', events?.length ? { events } : {});
    return response.data;
  },
};

export const smsConfigAPI = {
  get: async () => {
    const response = await api.get('/sms-config');
    return response.data;
  },
  update: async (data: {
    baseUrl?: string;
    route?: string;
    senderId?: string;
    isEnabled?: boolean;
    apiKey?: string;
  }) => {
    const response = await api.put('/sms-config', data);
    return response.data;
  },
  /** Verify the saved key against the provider; returns balance/credits. `mode`: which pair (the server's default is live). */
  test: async (mode?: 'test' | 'live') => {
    try {
      const response = await api.post('/sms-config/test', mode ? { mode } : {});
      return { ok: true, ...(response.data?.data ?? response.data ?? {}) };
    } catch (e: any) {
      return { ok: false, message: e?.response?.data?.message || 'Connection test failed' };
    }
  },
  /** DLT-approved templates registered on the provider account. */
  getProviderTemplates: async () => {
    try {
      const response = await api.get('/sms-config/provider-templates');
      const raw = response.data;
      return { ok: true, templates: Array.isArray(raw) ? raw : (raw?.data ?? []) };
    } catch (e: any) {
      return { ok: false, templates: [], message: e?.response?.data?.message || 'Could not load provider templates' };
    }
  },
  sendTest: async (data: { phoneNumber: string; message?: string; event?: string }) => {
    try {
      const response = await api.post('/sms-config/test-sms', data);
      return { ok: true, ...(response.data?.data ?? {}), message: response.data?.message };
    } catch (e: any) {
      return { ok: false, message: e?.response?.data?.message || 'Test SMS failed' };
    }
  },
  /** Preview which registered DLT template would back each action. */
  previewAutoMap: async () => {
    try {
      const response = await api.get('/sms-config/auto-map');
      const raw = response.data;
      return { ok: true, proposals: Array.isArray(raw) ? raw : (raw?.data ?? []) };
    } catch (e: any) {
      return { ok: false, proposals: [], message: e?.response?.data?.message || 'Auto-map failed' };
    }
  },
  /** Apply the mapping so real sends use the DLT-approved wording. */
  applyAutoMap: async (events?: string[]) => {
    try {
      const response = await api.post('/sms-config/auto-map', events?.length ? { events } : {});
      return { ok: true, message: response.data?.message, ...(response.data?.data ?? {}) };
    } catch (e: any) {
      return { ok: false, message: e?.response?.data?.message || 'Auto-map failed' };
    }
  },
};

// ─── ORDER NUMBERING (serialized order numbers: retail/bulk + B2B) ───────────
export interface OrderNumberingScope {
  prefix: string;
  suffix: string;
  padding: number;
  start: number;
  reset: 'never' | 'yearly' | 'monthly' | 'daily';
  format: string;
  enabled: boolean;
}

// ─── INVOICES (config/customiser, PDF, multi-channel send) ───────────────────
export const invoicesAPI = {
  /** Config + which required legal fields are still blank. */
  getConfig: async () => {
    const response = await api.get('/invoices/config');
    return response.data;
  },
  updateConfig: async (config: any) => {
    const response = await api.put('/invoices/config', config);
    return response.data;
  },
  /** Live PDF preview of UNSAVED settings (consumes no invoice number). */
  preview: async (config: any) => {
    const response = await api.post('/invoices/preview', { config }, { responseType: 'blob' });
    return response.data as Blob;
  },
  /** What the invoice will contain — for review before sending. */
  getForOrder: async (orderId: string) => {
    const response = await api.get(`/invoices/order/${orderId}`);
    return response.data;
  },
  downloadPdf: async (orderId: string) => {
    const response = await api.get(`/invoices/order/${orderId}/pdf`, { responseType: 'blob' });
    return response.data as Blob;
  },
  /** Send on one or more channels: email (PDF attached), whatsapp, sms. */
  send: async (orderId: string, opts: {
    channels: Array<'email' | 'whatsapp' | 'sms'>;
    email?: string; phone?: string; subject?: string; message?: string;
    invoiceUrl?: string; force?: boolean; expected_issued?: boolean;
  }) => {
    const response = await api.post(`/invoices/order/${orderId}/send`, opts);
    return response.data;
  },

  /**
   * Record the billing details the store produced OUTSIDE this software: the
   * invoice number its own accounting package issued, the invoice date, and who
   * sold the order. Sending `invoiceNumber: ''` clears it and hands numbering
   * back to the system series.
   */
  saveDetails: async (orderId: string, body: { invoiceNumber?: string; invoiceDate?: string; salesperson?: string }) => {
    const response = await api.put(`/invoices/order/${orderId}/details`, body);
    return response.data;
  },

  /** Upload the store's OWN invoice PDF — it replaces the generated one. */
  uploadManual: async (orderId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const response = await api.post(`/invoices/order/${orderId}/manual`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  /** Remove the uploaded PDF; the generated invoice applies again. */
  removeManual: async (orderId: string) => {
    const response = await api.delete(`/invoices/order/${orderId}/manual`);
    return response.data;
  },
};

export const orderNumberingAPI = {
  get: async () => {
    const response = await api.get('/settings/order-numbering');
    return response.data;
  },
  update: async (config: { retail: OrderNumberingScope; b2b: OrderNumberingScope; separateB2bSeries?: boolean }) => {
    const response = await api.put('/settings/order-numbering', config);
    return response.data;
  },
  /** Live preview for unsaved form values. */
  preview: async (scope: 'retail' | 'b2b', config: OrderNumberingScope) => {
    const response = await api.post('/settings/order-numbering/preview', { scope, config });
    return response.data;
  },
};

export const gstSettingsAPI = {
  get: async () => {
    const response = await api.get('/settings/gst');
    return response.data;
  },
  /** The registry key `gst` (v2 PATCH /commerce/settings/registry/gst): only the fields given change.
   *  `PUT /settings/gst` has no v2 route. */
  update: async (data: {
    enabled?: boolean;
    defaultRate?: number;
    showPriceIncludingGst?: boolean;
    showGstOnCheckout?: boolean;
  }) => {
    const response = await api.put('/settings/registry/gst', data);
    return response.data;
  },
};

export const bundlesAPI = {
  list: async (params?: { active?: boolean; search?: string }) => {
    const response = await api.get('/product-bundles', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/product-bundles/${id}`);
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/product-bundles', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/product-bundles/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/product-bundles/${id}`);
    return response.data;
  },
};

// Product Quantity-Based Bundles API (managed via product-bundles endpoint)
export const productQuantityBundlesAPI = {
  get: async (productId: string) => {
    const response = await api.get(`/product-bundles/product/${productId}/quantity`);
    return response.data;
  },
  update: async (productId: string, bundles: any[]) => {
    const response = await api.put(`/product-bundles/product/${productId}/quantity`, { bundles });
    return response.data;
  },
  delete: async (productId: string) => {
    const response = await api.delete(`/product-bundles/product/${productId}/quantity`);
    return response.data;
  },
};

/** `GET /api/v2/commerce/carts/summary` (CartRecoverySummaryView, MENU-1); money in rupees, null when unknown. */
export interface CartRecoverySummary {
  days: number;
  automation_enabled: boolean;
  abandoned: number;
  abandoned_value: number | null;
  active: number;
  chaseable: number;
  never_messaged: number;
  sent: number;
  failed: number;
  carts_messaged: number;
  links_opened: number;
  recovered: number;
  recovered_value: number | null;
}

export const cartsAPI = {
  /** Store-configurable cart timings (abandonment threshold, nudge cadence). */
  getSettings: async () => {
    const response = await api.get('/carts/admin/settings');
    return response.data?.data ?? response.data;
  },
  updateSettings: async (data: {
    abandonmentMinutes?: number; recoveryDelayHours?: number;
    maxRecoveryAttempts?: number; recoveryGapHours?: number;
    recoveryAutomationEnabled?: boolean;
  }) => {
    const response = await api.put('/carts/admin/settings', data);
    return response.data?.data ?? response.data;
  },
  /** The desk at a glance (MENU-1): carts to act on, then what the reminders brought back in `days` days. */
  getRecoverySummary: async (days?: number): Promise<CartRecoverySummary> => {
    const response = await api.get('/carts/admin/summary', { params: days ? { days } : undefined });
    return response.data?.data ?? response.data;
  },
  /** Paged by limit/offset — the same contract routes/orders.ts uses, so the
   *  admin has one pagination shape, not two. `total` survives the response
   *  interceptor as a non-enumerable property on the returned array. */
  listAdmin: async (params?: {
    status?: string; search?: string; includeGuests?: boolean;
    /** GT-1065: only carts whose buyer had ordered here before (a server filter, so the total follows it). */
    repeatCustomer?: boolean;
    limit?: number; offset?: number;
  }) => {
    const response = await api.get('/carts/admin', { params });
    return response.data;
  },
  exportAdmin: async (params?: { includeGuests?: boolean }) => {
    const response = await api.get('/carts/admin/export', { params });
    return response.data;
  },
  /** The store's Reminder → Persuasion → Discount recovery flow. The
   *  response interceptor (`normalizeResponse`) already unwraps the backend's
   *  `{success, data}` envelope down to `response.data` itself — every method
   *  in this file returns THAT directly, never a second `.data` on top of it. */
  getRecoverySteps: async () => {
    const response = await api.get('/carts/admin/recovery-steps');
    return response.data;
  },
  updateRecoverySteps: async (steps: unknown) => {
    const response = await api.put('/carts/admin/recovery-steps', { steps });
    return response.data;
  },
  /** This store's own live, APPROVED WhatsApp templates — for the flow's per-step Custom mode. */
  listWhatsAppTemplates: async () => {
    const response = await api.get('/carts/admin/whatsapp-templates');
    return Array.isArray(response.data) ? response.data : [];
  },
  getWhatsAppTemplate: async (id: string) => {
    const response = await api.get(`/carts/admin/whatsapp-templates/${id}`);
    return response.data;
  },
  getDetail: async (cartId: string) => {
    const response = await api.get(`/carts/admin/${cartId}`);
    return response.data;
  },
  /**
   * `channel` is optional — omit it (as the Abandoned Carts LIST page's quick
   * action still does) for the original auto-priority (WhatsApp-first, SMS
   * fallback) behaviour. The cart DETAIL page always passes one explicitly so
   * staff can pick WhatsApp/SMS/Email. Response `data` is `{ok, channel, reason?}`.
   */
  sendRecovery: async (cartId: string, body?: { channel: 'whatsapp' | 'sms' | 'email' }) => {
    const response = await api.post(`/carts/${cartId}/send-recovery`, body);
    return response.data;
  },
  addNote: async (cartId: string, text: string) => {
    const response = await api.post(`/carts/admin/${cartId}/notes`, { text });
    return response.data;
  },
  /**
   * Empty this cart so the shopper starts fresh, and stop recovery messages for
   * it. The server also RETIRES the cart — emptying alone would be undone by the
   * shopper's own browser on its next sync. The cart row is kept for the record.
   */
  clearCart: async (cartId: string, body?: { reason?: string }) => {
    const response = await api.post(`/carts/admin/${cartId}/clear`, body ?? {});
    return response.data;
  },
  /** Attach an existing active coupon, or mint a one-off `RECOVER-XXXXXX` code. */
  applyDiscount: async (
    cartId: string,
    body:
      | { mode: 'existing'; couponCode: string }
      | { mode: 'generate'; type: 'percentage' | 'fixed'; value: number; maxDiscount?: number; expiresInDays?: number }
  ) => {
    const response = await api.post(`/carts/admin/${cartId}/discount`, body);
    return response.data;
  },
  removeDiscount: async (cartId: string) => {
    const response = await api.delete(`/carts/admin/${cartId}/discount`);
    return response.data;
  },
  /** Toggle a shipping/COD waiver on an abandoned cart's estimated charges —
   *  honored at the real checkout, not just shown in the admin. */
  updateCharges: async (cartId: string, body: { shippingWaived?: boolean; codWaived?: boolean }) => {
    const response = await api.put(`/carts/admin/${cartId}/charges`, body);
    return response.data;
  },
  /** Every WhatsApp/SMS/Email attempt made for this cart (automated flow +
   *  manual sends), newest first — `status:'sent'` means the provider ACCEPTED
   *  the request, not confirmed delivery (no delivery-receipt webhook exists). */
  getRecoveryLog: async (cartId: string) => {
    const response = await api.get(`/carts/admin/${cartId}/recovery-log`);
    return Array.isArray(response.data) ? response.data : [];
  },

  /** Recovery link shortened PER CHANNEL (gc.mw when the store prefers the
   *  platform shortener) — one link each for WhatsApp/SMS/Email so opens can
   *  be attributed to the channel that actually produced them. */
  /** The full recovery flow for one cart: what was sent, what is queued next,
   *  when it is due and the wording that will be used. Timing mirrors the
   *  sweep's own math, so the screen can't predict a different moment. */
  getSchedule: async (cartId: string) => {
    const response = await api.get(`/carts/admin/${cartId}/schedule`);
    return response.data;
  },

  /** Who has worked this cart, and who would earn the ASSISTED sale if it
   *  converts now (same precedence salesAttribution applies at finalisation). */
  getTeam: async (cartId: string) => {
    const response = await api.get(`/carts/admin/${cartId}/team`);
    return response.data;
  },

  getLinks: async (cartId: string) => {
    const response = await api.get(`/carts/admin/${cartId}/links`);
    // NOTE: the axios interceptor already unwraps {success,data} — reading
    // `.data.data` here would silently yield undefined (COMMON_MISTAKES #187).
    return response.data;
  },
};

// Cross-store customer journey/behaviour (public.customer_activity, store-scoped
// reads) — powers the journey timeline on cart-recovery and order pages.
export const journeyAPI = {
  customerJourney: async (customerId: string, limit = 100) => {
    const response = await api.get(`/analytics/customers/${customerId}/journey`, { params: { limit } });
    return response.data;
  },
  customerBehavior: async (customerId: string) => {
    const response = await api.get(`/analytics/customers/${customerId}/behavior`);
    return response.data;
  },
};

// Store Customers API — the shoppers who registered/ordered on THIS store.
// (Distinct from usersAPI, which is admin/staff accounts.)
export interface CustomerListParams {
  page?: number;
  limit?: number;
  search?: string;
  /** A sales-channel code, or `unrecorded`. */
  origin?: string;
  kind?: 'b2b' | 'retail';
  activity?: 'ordered' | 'never' | 'once' | 'repeat';
  tag?: string;
}

/** commerce CustomerSummaryView: the store's customers at a glance (store staff excluded, as in the list). */
export interface CustomerSummary {
  customers: number;
  wholesale: number;
  ordered: number;
  never_ordered: number;
  repeat: number;
  unrecorded: number;
  channels: Array<{ code: string; label: string; customers: number }>;
  tags: Array<{ tag: string; customers: number }>;
}

export const customersAPI = {
  /** Every filter is applied by the server across the whole directory, before the page is cut. */
  getAll: async (params?: CustomerListParams) => {
    const response = await api.get('/customers', { params });
    return response.data;
  },
  /** The directory at a glance: counts, every sales channel with its count, and the tags in use. */
  summary: async (): Promise<CustomerSummary> => {
    const response = await api.get('/customers/summary');
    return (response.data?.data ?? response.data) as CustomerSummary;
  },
  getById: async (customerId: string) => {
    const response = await api.get(`/customers/${customerId}`);
    return response.data?.data ?? response.data;
  },
  /** The store's own tags and note on a customer (customers.manage). An empty note clears it. */
  updateNotes: async (customerId: string, body: { tags?: string[]; notes?: string }): Promise<{ tags: string[]; notes: string | null }> => {
    const response = await api.patch(`/customers/${customerId}`, body);
    return (response.data?.data ?? response.data) as { tags: string[]; notes: string | null };
  },
  // Mint a customer-portal share link (no login for the B2B buyer). Returns { token, path }.
  mintPortalToken: async (customerId: string, opts?: { label?: string; expiresAt?: string | null }) => {
    const response = await api.post(`/customers/${customerId}/portal-token`, opts || {});
    return response.data?.data || response.data;
  },
  // Duplicate-account handling — one real person split across two accounts
  // (one email-only, one phone-only) with no way to tell they're the same
  // person until a customer OTP-proves it by trying to link the missing
  // identifier onto their own account and hitting the other one.
  listDuplicates: async (status: 'open' | 'merged' | 'dismissed' | 'all' = 'open') => {
    const response = await api.get('/customers/duplicates', { params: { status } });
    return response.data?.data ?? response.data ?? [];
  },
  flagDuplicate: async (customerIdA: string, customerIdB: string) => {
    const response = await api.post('/customers/duplicates', { customerIdA, customerIdB });
    return response.data;
  },
  dismissDuplicate: async (flagId: string) => {
    const response = await api.post(`/customers/duplicates/${flagId}/dismiss`);
    return response.data;
  },
  mergeDuplicate: async (flagId: string, winnerId: string) => {
    const response = await api.post(`/customers/duplicates/${flagId}/merge`, { winnerId });
    return response.data;
  },
};

// Users API
export const usersAPI = {
  getAll: async (params?: {
    page?: number;
    limit?: number;
    search?: string;
    role?: string;
  }) => {
    const response = await api.get('/users', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/users/${id}`);
    return response.data;
  },
  // NOTE: /users is the STAFF collection (backend guards it with
  // staff.read/manage/delete) and exposes only list/get/create/update/delete.
  // The `/users/:id/orders`, `/addresses`, `/browsed-products` and
  // `/reset-password` methods that used to live here called routes that have
  // never existed — every one 404'd. Customer-shaped data comes from
  // `customersAPI.getById`, which returns profile + orders + addresses + totals
  // in a single request.
};

// Logs API
/** Refund pipeline (request -> approve -> execute). `POST /refunds` accepts ANY
 *  order, which is what lets an already-cancelled order still be refunded. */
export const refundsAPI = {
  create: async (payload: {
    orderId?: string; orderNumber?: string;
    source?: 'rto' | 'cancellation' | 'credit_note' | 'manual';
    amount: number; method?: string; reason?: string; reference?: string;
    adjustedOrderNumber?: string;
  }) => {
    const response = await api.post('/refunds', payload);
    return response.data;
  },
};

export const logsAPI = {
  getLogs: async (params?: {
    type?: 'error' | 'combined' | 'exceptions' | 'rejections';
    date?: string;
    limit?: number;
    level?: 'error' | 'warn' | 'info' | 'http' | 'debug';
  }) => {
    const response = await api.get('/logs', { params });
    // Backend returns: { success: true, data: { logs: [], total: number, file: string, exists: boolean, filters: {} } }
    // Return as-is, let frontend handle normalization
    return response.data;
  },
  getLogFiles: async () => {
    const response = await api.get('/logs/files');
    // Backend returns: { success: true, data: { files: [], filesByType: {}, total: number } }
    // Return as-is, let frontend handle normalization
    return response.data;
  },
};

// FAQs API
export const faqsAPI = {
  // v2: the staff list (every question, off ones too); `groupId` narrows to one FAQ group.
  getAll: async (params?: { category?: string; categories?: string; active?: boolean; groupId?: string; search?: string; limit?: number; offset?: number }) => {
    const response = await api.get('/faqs', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/faqs/${id}`);
    return response.data;
  },
  // A question belongs to an FAQ group (`faqGroupId`, null = no group); `category` is the old
  // Node field, never stored (the v2 route leaves it out).
  create: async (data: {
    question: string;
    answer: string;
    category?: string;
    faqGroupId?: string | null;
    displayOrder?: number;
    isActive?: boolean;
  }) => {
    const response = await api.post('/faqs', data);
    return response.data;
  },
  update: async (id: string, data: {
    question?: string;
    answer?: string;
    category?: string;
    faqGroupId?: string | null;
    displayOrder?: number;
    isActive?: boolean;
  }) => {
    const response = await api.put(`/faqs/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/faqs/${id}`);
    return response.data;
  },
};

export const faqGroupsAPI = {
  getAll: async (params?: { active?: boolean }) => {
    const response = await api.get('/faq-groups', { params });
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/faq-groups/${id}`);
    return response.data;
  },
  create: async (data: {
    name: string;
    description?: string;
    items?: { question: string; answer: string; order?: number }[];
    isActive?: boolean;
    displayOrder?: number;
  }) => {
    const response = await api.post('/faq-groups', data);
    return response.data;
  },
  update: async (id: string, data: {
    name?: string;
    description?: string;
    items?: { question: string; answer: string; order?: number }[];
    isActive?: boolean;
    displayOrder?: number;
  }) => {
    const response = await api.put(`/faq-groups/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/faq-groups/${id}`);
    return response.data;
  },
};

// Specifications API
export const specificationsAPI = {
  getAll: async (params?: { productId?: string; shared?: boolean; active?: boolean }) => {
    // Backend route: GET /api/v1/specifications
    const response = await api.get('/specifications', { params });
    // Response format: { success: true, data: [...], count: number }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  getById: async (id: string) => {
    // Backend route: GET /api/v1/specifications/:id
    const response = await api.get(`/specifications/${id}`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  getByProductId: async (productId: string) => {
    // Backend route: GET /api/v1/specifications/product/:productId
    const response = await api.get(`/specifications/product/${productId}`);
    // Response format: { success: true, data: { type: "inline"|"linked", sections: [...] } }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  create: async (data: {
    name: string;
    slug?: string;
    productId?: string;
    sections: Array<{
      heading: string;
      items: Array<{ key: string; value: string }>;
    }>;
    isActive?: boolean;
  }) => {
    // Backend route: POST /api/v1/specifications
    const response = await api.post('/specifications', data);
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  update: async (id: string, data: {
    name?: string;
    slug?: string;
    sections?: Array<{
      heading: string;
      items: Array<{ key: string; value: string }>;
    }>;
    isActive?: boolean;
  }) => {
    // Backend route: PUT /api/v1/specifications/:id
    const response = await api.put(`/specifications/${id}`, data);
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  delete: async (id: string) => {
    // Backend route: DELETE /api/v1/specifications/:id
    const response = await api.delete(`/specifications/${id}`);
    // Response format: { success: true, message: "..." }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  assignToProduct: async (id: string, productId: string) => {
    // Backend route: POST /api/v1/specifications/:id/assign-to-product
    const response = await api.post(`/specifications/${id}/assign-to-product`, { productId });
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
};

// Tags API
export const tagsAPI = {
  getAll: async (params?: { active?: boolean; search?: string; limit?: number }) => {
    // Backend route: GET /api/v1/tags
    const response = await api.get('/tags', { params });
    // Response format: { success: true, data: [...], count: number }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  getById: async (id: string) => {
    // Backend route: GET /api/v1/tags/:id
    const response = await api.get(`/tags/${id}`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  getBySlug: async (slug: string) => {
    // Backend route: GET /api/v1/tags/slug/:slug
    const response = await api.get(`/tags/slug/${slug}`);
    // Response format: { success: true, data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  create: async (data: {
    name: string;
    slug?: string;
    description?: string;
    isActive?: boolean;
  }) => {
    // Backend route: POST /api/v1/tags
    const response = await api.post('/tags', data);
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  bulkCreate: async (names: string[]) => {
    // Backend route: POST /api/v1/tags/bulk-create
    const response = await api.post('/tags/bulk-create', { names });
    // Response format: { success: true, message: "...", data: [...] }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  update: async (id: string, data: {
    name?: string;
    description?: string;
    isActive?: boolean;
  }) => {
    // Backend route: PUT /api/v1/tags/:id
    const response = await api.put(`/tags/${id}`, data);
    // Response format: { success: true, message: "...", data: {...} }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
  delete: async (id: string) => {
    // Backend route: DELETE /api/v1/tags/:id
    const response = await api.delete(`/tags/${id}`);
    // Response format: { success: true, message: "..." }
    const responseData = response.data;
    if (responseData?.success && responseData.data) {
      return responseData.data;
    }
    return responseData?.data || responseData;
  },
};

// ─── MODULES API ────────────────────────────────────────────────────────────
export const modulesAPI = {
  list: async () => {
    const response = await api.get('/modules');
    return response.data;
  },
  getRegistry: async () => {
    const response = await api.get('/modules/registry');
    return response.data;
  },
  toggle: async (key: string, enabled: boolean) => {
    const response = await api.put(`/modules/${key}`, { enabled });
    return response.data;
  },
  updateConfig: async (key: string, enabled: boolean, config: any) => {
    const response = await api.put(`/modules/${key}`, { enabled, config });
    return response.data;
  },
  bulkUpdate: async (modules: Array<{ key: string; enabled: boolean }>) => {
    const response = await api.post('/modules/bulk', { modules });
    return response.data;
  },
  initialize: async () => {
    const response = await api.post('/modules/initialize');
    return response.data;
  },
  storeTypes: async () => {
    const response = await api.get('/modules/store-types');
    return response.data;
  },
  applyStoreType: async (type: string) => {
    const response = await api.post('/modules/apply-store-type', { type });
    return response.data;
  },
};

// ─── BILLING API ─────────────────────────────────────────────────────────────
export const billingAPI = {
  getInvoices: async (params?: { page?: number; limit?: number; status?: string; kind?: 'ship' | 'platform' | 'instalment'; billing_month?: string } | { review_month: string }) => {
    const response = await api.get('/billing/invoices', { params });
    return response.data;
  },
  /** What is due and paid to Growcord; WALLET-PAY-1: `wallet_pay` says whether due invoices are paid from the wallet. */
  getOverview: async (): Promise<{
    total_due?: number; total_paid?: number; invoice_count?: number;
    wallet_pay?: { on: boolean; when: 'due_date' | 'on_issue'; kinds: string[] } | null;
  }> => {
    const response = await api.get('/billing/overview');
    return response.data;
  },
  getInvoiceById: async (id: string) => {
    const response = await api.get(`/billing/invoices/${id}`);
    return response.data;
  },
  getUsage: async (params?: { period?: 'current' | 'last' }) => {
    const response = await api.get('/billing/usage', { params });
    return response.data;
  },
  /** One invoice with every order it charged commission on, and how the list ties to it. */
  getInvoiceStatement: async (id: string) => {
    const response = await api.get(`/billing/invoices/${id}`);
    return response.data;
  },
  /** Amount-specific UPI request for an open Growcord invoice. */
  getInvoicePaymentLink: async (id: string) => {
    const response = await api.get(`/billing/invoices/${id}/payment`);
    return response.data;
  },
  /** Create/resume Razorpay Checkout using Growcord's platform account. */
  createInvoiceRazorpayCheckout: async (id: string) => {
    const response = await api.post(`/billing/invoices/${id}/payment/razorpay`);
    return response.data;
  },
  /** Verify the Razorpay callback and post the payment to Growcord Books. */
  verifyInvoiceRazorpayPayment: async (id: string, payload: {
    razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string;
  }) => {
    const response = await api.post(`/billing/invoices/${id}/payment/razorpay/verify`, payload);
    return response.data;
  },
  /** The numbered GST tax invoice, as Growcord's books print it. */
  downloadTaxInvoice: async (id: string): Promise<Blob> => {
    const response = await api.get(`/billing/invoices/${id}/tax-invoice.pdf`, { responseType: 'blob', timeout: 120000 });
    return response.data;
  },
  /** The order-wise statement behind the invoice — its own PDF. */
  downloadOrderStatement: async (id: string): Promise<Blob> => {
    const response = await api.get(`/billing/invoices/${id}/orders.pdf`, { responseType: 'blob', timeout: 120000 });
    return response.data;
  },
  /** SHIP-INV-1: a Growcord Ship invoice's parcel list (AWB, order, day, taxable, GST, total). */
  downloadParcelList: async (id: string): Promise<Blob> => {
    const response = await api.get(`/billing/invoices/${id}/parcels.pdf`, { responseType: 'blob', timeout: 120000 });
    return response.data;
  },
  // Payments use Growcord's Razorpay Checkout and are posted to the linked
  // Growcord Books invoice after server-side verification.

  // BUY-1 (owner 25 Nov 2026): a store admin buys a Growcord product's plan from Billing.
  /** Growcord's products (the public catalogue): {products: [{code, name, tagline, host}]}. */
  getProducts: async () => {
    const response = await api.get('/billing/products');
    return response.data;
  },
  /** One product's plans: {product: {code, name}, plans: [{id, name, price_minor, currency, interval, features, cta, ...}]}. */
  getProductPlans: async (code: string) => {
    const response = await api.get(`/billing/products/${encodeURIComponent(code)}/plans`);
    return response.data;
  },
  /** The store's own purchases, newest first. */
  getPurchases: async () => {
    const response = await api.get('/billing/purchases');
    return response.data;
  },
  /** Starts a checkout for a plan: the price and the Razorpay order come from the server. */
  startPurchase: async (payload: { plan_id: string; phone: string; dial_code?: string; name?: string }) => {
    const response = await api.post('/billing/purchases', payload);
    return response.data;
  },
  /** Razorpay Checkout's signed answer for a purchase. */
  verifyPurchase: async (purchaseId: string, payload: {
    razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string;
  }) => {
    const response = await api.post(`/billing/purchases/${encodeURIComponent(purchaseId)}/verify`, payload);
    return response.data;
  },

  // PSVC-1 (owner 25 Nov 2026): product work per product at the store's proposal rates.
  /** {rates, totals, catalogue: {active_products, with_a_plus}}; paise, before GST. */
  getProductServices: async () => {
    const response = await api.get('/billing/product-services');
    return response.data;
  },
  /** The work rows, newest first. `status` may be `open` (asked or in progress); `product_ids` is a comma list. */
  getProductServiceItems: async (params: { kind?: string; status?: string; product_ids?: string; limit?: number; offset?: number }) => {
    const response = await api.get('/billing/product-services/items', { params });
    return response.data;
  },
  /** Asks Growcord for one kind of work on up to 500 products: {created, skipped, not_found, items}. */
  askProductService: async (payload: { kind: string; product_ids: string[]; note?: string }) => {
    const response = await api.post('/billing/product-services/requests', payload);
    return response.data;
  },
  /** Cancels a row Growcord has not started. */
  cancelProductService: async (id: string, reason?: string) => {
    const response = await api.post(`/billing/product-services/requests/${encodeURIComponent(id)}/cancel`, reason ? { reason } : {});
    return response.data;
  },
};

// ─── SUPPORT TICKETS API ─────────────────────────────────────────────────────
// TICKETS-1 (owner 25 Nov 2026): the store's tickets to Growcord. Since SUP-ALL-1 (owner 1 Dec 2026) any
// member raises and follows their own; support.read reads all, support.manage answers all (ticket.may_answer).
export const supportAPI = {
  list: async (status: 'open' | 'closed' | 'all' = 'open') => {
    const response = await api.get('/support/tickets', { params: { status } });
    return response.data;
  },
  create: async (payload: {
    subject: string; description?: string; priority?: string;
    related_to?: string; related_ref?: string; due_at?: string;
  }) => {
    const response = await api.post('/support/tickets', payload);
    return response.data;
  },
  /** One ticket: {ticket, messages, files}. */
  get: async (id: string) => {
    const response = await api.get(`/support/tickets/${encodeURIComponent(id)}`);
    return response.data;
  },
  reply: async (id: string, body: string) => {
    const response = await api.post(`/support/tickets/${encodeURIComponent(id)}/messages`, { body });
    return response.data;
  },
  /**
   * Files for a ticket in ONE multipart request (at most 5, 50 MB each): `file` for any file,
   * `audio` for a voice note, `screenshot` for a screen capture. `messageId` puts them under a reply.
   */
  uploadFiles: async (id: string, parts: Array<{ field: 'file' | 'audio' | 'screenshot'; blob: Blob; name: string }>, messageId?: string) => {
    const form = new FormData();
    for (const p of parts) form.append(p.field, p.blob, p.name);
    const response = await api.post(`/support/tickets/${encodeURIComponent(id)}/files`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
      ...(messageId ? { params: { message_id: messageId } } : {}),
    });
    return response.data;
  },
  /** A short signed link to one file: {url, expires_in}. */
  fileUrl: async (id: string, fileId: string) => {
    const response = await api.get(`/support/tickets/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}/url`);
    return response.data;
  },
  close: async (id: string) => {
    const response = await api.post(`/support/tickets/${encodeURIComponent(id)}/close`);
    return response.data;
  },
};

// ─── B2B API ──────────────────────────────────────────────────────────────────
export const b2bAPI = {
  // ── Applications inbox (storefront /b2b-register lands here) ──
  getApplications: async (status?: 'pending' | 'approved' | 'rejected') => {
    const response = await api.get('/b2b/applications', { params: status ? { status } : {} });
    return response.data;
  },
  approveApplication: async (id: string, data: { tier?: string; credit_limit?: number; credit_days?: number; note?: string }) => {
    const response = await api.post(`/b2b/applications/${id}/approve`, data);
    return response.data;
  },
  rejectApplication: async (id: string, note?: string) => {
    const response = await api.post(`/b2b/applications/${id}/reject`, { note });
    return response.data;
  },
  // ── Store B2B settings — tiers/plans + default discount (pricing P4/P5) ──
  getSettings: async () => {
    const response = await api.get('/b2b/settings');
    return response.data;
  },
  updateSettings: async (data: any) => {
    const response = await api.put('/b2b/settings', data);
    return response.data;
  },
  // ── Bulk / quantity slabs (pricing P2/P3) ──
  getSlabs: async (productId?: string) => {
    const response = await api.get('/b2b/slabs', { params: productId ? { product_id: productId } : {} });
    return response.data;
  },
  createSlab: async (data: any) => {
    const response = await api.post('/b2b/slabs', data);
    return response.data;
  },
  updateSlab: async (id: string, data: any) => {
    const response = await api.put(`/b2b/slabs/${id}`, data);
    return response.data;
  },
  deleteSlab: async (id: string) => {
    const response = await api.delete(`/b2b/slabs/${id}`);
    return response.data;
  },
  // ── B2B customers = approved applicants (these are the real "accounts") ──
  getB2BCustomers: async () => {
    const response = await api.get('/b2b/customers');
    return response.data;
  },
  getCustomer: async (customerId: string) => {
    const response = await api.get(`/b2b/customers/${customerId}`);
    return response.data;
  },
  updateCustomer: async (customerId: string, data: {
    is_b2b?: boolean; b2b_tier?: string | null; gstin?: string | null;
    credit_limit?: number; credit_days?: number; price_list_id?: string | null;
  }) => {
    const response = await api.put(`/b2b/customers/${customerId}`, data);
    return response.data;
  },
  // Staff-initiated onboarding — no storefront application needed. Either
  // promotes an existing customer (customerId, or found by phone) or creates a
  // brand-new one for a phone-order lead. See POST /b2b/customers.
  createCustomer: async (data: {
    customerId?: string;
    phone?: string; dialCode?: string; email?: string; name?: string;
    companyName?: string; gstin?: string;
    tier?: string; credit_limit?: number; credit_days?: number; price_list_id?: string;
  }) => {
    const response = await api.post('/b2b/customers', data);
    return response.data;
  },
  // ── Negotiated per-account contracts (pricing P1 — highest) ──
  getProductContracts: async (productId: string) => {
    const response = await api.get(`/b2b/contracts/product/${productId}`);
    return response.data;
  },
  // Contracts negotiated for ONE customer, across products.
  getContracts: async (customerId: string) => {
    const response = await api.get(`/b2b/contracts/${customerId}`);
    return response.data;
  },
  createContract: async (data: {
    customer_id: string; product_id: string; variation_id?: string | null;
    unit_price: number; valid_from?: string | null; valid_until?: string | null;
  }) => {
    const response = await api.post('/b2b/contracts', data);
    return response.data;
  },
  deleteContract: async (id: string) => {
    const response = await api.delete(`/b2b/contracts/${id}`);
    return response.data;
  },
  // Price Lists
  getPriceLists: async () => {
    const response = await api.get('/b2b/price-lists');
    return response.data;
  },
  createPriceList: async (data: any) => {
    const response = await api.post('/b2b/price-lists', data);
    return response.data;
  },
  updatePriceList: async (id: string, data: any) => {
    const response = await api.put(`/b2b/price-lists/${id}`, data);
    return response.data;
  },
  deletePriceList: async (id: string) => {
    const response = await api.delete(`/b2b/price-lists/${id}`);
    return response.data;
  },
  // Price Rules
  getPriceRules: async (priceListId: string) => {
    const response = await api.get(`/b2b/price-lists/${priceListId}/rules`);
    return response.data;
  },
  createPriceRule: async (priceListId: string, data: any) => {
    const response = await api.post(`/b2b/price-lists/${priceListId}/rules`, data);
    return response.data;
  },
  updatePriceRule: async (priceListId: string, ruleId: string, data: any) => {
    const response = await api.put(`/b2b/price-lists/${priceListId}/rules/${ruleId}`, data);
    return response.data;
  },
  deletePriceRule: async (priceListId: string, ruleId: string) => {
    const response = await api.delete(`/b2b/price-lists/${priceListId}/rules/${ruleId}`);
    return response.data;
  },
  // MOQ Rules
  getMOQRules: async (priceListId: string) => {
    const response = await api.get(`/b2b/price-lists/${priceListId}/moq`);
    return response.data;
  },
  createMOQRule: async (priceListId: string, data: any) => {
    const response = await api.post(`/b2b/price-lists/${priceListId}/moq`, data);
    return response.data;
  },
  updateMOQRule: async (priceListId: string, ruleId: string, data: any) => {
    const response = await api.put(`/b2b/price-lists/${priceListId}/moq/${ruleId}`, data);
    return response.data;
  },
  deleteMOQRule: async (priceListId: string, ruleId: string) => {
    const response = await api.delete(`/b2b/price-lists/${priceListId}/moq/${ruleId}`);
    return response.data;
  },
};

// ─── CREDIT CONTROL API (Books: the limit, terms and hold the order desk enforces) ──
/**
 * The ONE place a customer's credit limit, payment terms and hold are read and written
 * (Books `customer_credit_control`, v2 `/api/v2/books/credit-control/*`): the order desk's
 * guard and the invoice due date read these. The Credit Control page and the B2B screens
 * both go through here; the wholesale profile's own `credit_limit` / `credit_days` are only
 * its onboarding mirror. Amounts are rupees; `null` clears a field, an absent key keeps it.
 * Every helper answers the payload itself.
 */
export const creditControlAPI = {
  /** Customers to act on (on hold or over the limit); `all` adds everyone on credit. */
  watchlist: async (all?: boolean) => {
    const response = await api.get('/credit-control/watchlist', { params: all ? { all: true } : {} });
    return payload(response);
  },
  status: async (customerId: string) => {
    const response = await api.get(`/credit-control/status/${customerId}`);
    return payload(response);
  },
  saveSettings: async (customerId: string, data: { creditLimit?: number | null; paymentTermsDays?: number | null; note?: string | null }) => {
    const response = await api.put(`/credit-control/settings/${customerId}`, data);
    return payload(response);
  },
  setHold: async (customerId: string, onHold: boolean, reason?: string | null) => {
    const response = await api.put(`/credit-control/hold/${customerId}`, { onHold, reason: onHold ? (reason ?? null) : null });
    return payload(response);
  },
};

// ─── MARKETING API ────────────────────────────────────────────────────────────
export const marketingAPI = {
  getCampaigns: async (params?: { page?: number; limit?: number; status?: string; channel?: string }) => {
    const response = await api.get('/marketing/campaigns', { params });
    return response.data;
  },
  getCampaignById: async (id: string) => {
    const response = await api.get(`/marketing/campaigns/${id}`);
    return response.data;
  },
  createCampaign: async (data: any) => {
    const response = await api.post('/marketing/campaigns', data);
    return response.data;
  },
  updateCampaign: async (id: string, data: any) => {
    const response = await api.put(`/marketing/campaigns/${id}`, data);
    return response.data;
  },
  deleteCampaign: async (id: string) => {
    const response = await api.delete(`/marketing/campaigns/${id}`);
    return response.data;
  },
  sendCampaign: async (id: string) => {
    const response = await api.post(`/marketing/campaigns/${id}/send`);
    return response.data;
  },
  getAbandonedCarts: async (params?: { page?: number; limit?: number; status?: string }) => {
    const response = await api.get('/marketing/abandoned-carts', { params });
    return response.data;
  },
  recoverAbandonedCart: async (id: string, channel: 'whatsapp' | 'sms' | 'email') => {
    const response = await api.post(`/marketing/abandoned-carts/recover/${id}`, { channel });
    return response.data;
  },
};

// ─── CRM API ──────────────────────────────────────────────────────────────────
export const crmAPI = {
  getContacts: async (params?: { page?: number; limit?: number; search?: string; tag?: string }) => {
    const response = await api.get('/crm/contacts', { params });
    return response.data;
  },
  getContactById: async (id: string) => {
    const response = await api.get(`/crm/contacts/${id}`);
    return response.data;
  },
  createContact: async (data: any) => {
    const response = await api.post('/crm/contacts', data);
    return response.data;
  },
  updateContact: async (id: string, data: any) => {
    const response = await api.put(`/crm/contacts/${id}`, data);
    return response.data;
  },
  deleteContact: async (id: string) => {
    const response = await api.delete(`/crm/contacts/${id}`);
    return response.data;
  },
  getInteractions: async (contactId: string) => {
    const response = await api.get(`/crm/contacts/${contactId}/interactions`);
    return response.data;
  },
  addInteraction: async (contactId: string, data: any) => {
    const response = await api.post(`/crm/contacts/${contactId}/interactions`, data);
    return response.data;
  },
};

// ─── PACKAGE BOXES API ────────────────────────────────────────────────────────
export const packageBoxesAPI = {
  getAll: async () => {
    const response = await api.get('/packages');
    return response.data;
  },
  /**
   * `name` is the only thing a box genuinely needs. The outer sides, the inner
   * sides in mm, the empty weight, what it carries and what it costs are all
   * optional, and an omitted key is left untouched by the server's merge — so a
   * form that shows five fields cannot blank the other seven. The catalogue's
   * own normaliser (`services/wms/boxCatalogue.ts`) is what reads them.
   */
  create: async (data: Record<string, unknown>) => {
    const response = await api.post('/packages', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/packages/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/packages/${id}`);
    return response.data;
  },
};

// ─── INVENTORY API ────────────────────────────────────────────────────────────
/**
 * DOWNLOADS — the request system (migration 211).
 *
 * A big export is no longer a GET that blocks until the file is built. You ASK
 * for it, the server builds it in the background, and it waits in a list you
 * can come back to — so a 30MB catalogue export survives navigating away, and
 * no request is held open for the 10s the build takes.
 */
export interface DataJob {
  id: string;
  direction: 'export' | 'import';
  dataset: string;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'expired' | 'cancelled';
  params?: Record<string, any>;
  requested_by_name?: string | null;
  file_name?: string | null;
  file_size?: number | null;
  source_name?: string | null;
  total_rows?: number | null;
  /** Rows applied so far — a queued import reports more than a spinner. */
  done_rows?: number;
  ok_rows?: number;
  failed_rows?: number;
  skipped_rows?: number;
  unchanged_rows?: number;
  detail?: string | null;
  error?: string | null;
  summary?: any;
  started_at?: string | null;
  finished_at?: string | null;
  expires_at?: string | null;
  download_count?: number;
  created_at: string;
}

/**
 * What an import answers with — the SAME shape whichever sheet it was.
 *
 * `queued: true` means the file was accepted and is being applied in the
 * background (over ~300 rows), so the counts are not here yet: they arrive on
 * the job. Anything else is the old synchronous shape, unchanged.
 */
export interface ImportResponse {
  queued?: boolean;
  /** Which sheet the server recognised — 'inventory' | 'batches' | … */
  sheet?: string;
  sheet_label?: string;
  job_id?: string | null;
  job?: DataJob;
  total_rows?: number;
  message?: string;
  [key: string]: any;
}

export interface SheetColumnHelp {
  header: string;
  role: 'key' | 'context' | 'instruct' | 'edit';
  role_label: string;
  required: 'yes' | 'no' | 'conditional';
  required_when: string | null;
  accepts: string;
  format: string;
  does: string;
}

export const exportsAPI = {
  /** What can be downloaded, and every column's meaning. */
  catalog: async (): Promise<{
    format_note: string; blank_note: string;
    datasets: Array<{ key: string; label: string; retention_days: number }>;
    columns: { inventory: SheetColumnHelp[]; batches: SheetColumnHelp[] };
  }> => {
    const r = await api.get('/exports/catalog');
    return r.data?.data ?? r.data;
  },

  /** Ask for a file. Returns at once with a queued job. */
  request: async (dataset: string, params?: Record<string, any>): Promise<DataJob> => {
    const r = await api.post('/exports', { dataset, params: params ?? {} });
    return r.data?.data ?? r.data;
  },

  /**
   * `unavailable` is returned by stores migration 211 has not reached yet —
   * a state, not an error, so callers must check it rather than assume rows.
   */
  list: async (opts: { direction?: string; limit?: number; offset?: number } = {}):
    Promise<{ rows: DataJob[]; total: number; unavailable?: boolean; reason?: string }> => {
    const r = await api.get('/exports', { params: opts });
    return r.data?.data ?? r.data;
  },

  get: async (id: string): Promise<DataJob> => {
    const r = await api.get(`/exports/${id}`);
    return r.data?.data ?? r.data;
  },

  /** The per-row log. `onlyProblems` is the view that matters on a big import. */
  rows: async (id: string, opts: { onlyProblems?: boolean; limit?: number; offset?: number } = {}) => {
    const r = await api.get(`/exports/${id}/rows`, { params: opts });
    return r.data?.data ?? r.data;
  },

  /**
   * The rows an import could NOT apply, as a file. For the Inventory sheet it is
   * the same sheet holding only those rows plus `Sheet Line` and `Problem` —
   * fix it and send it straight back through Import.
   */
  problemRows: async (id: string): Promise<{ blob: Blob; fileName: string }> => {
    const r = await api.get(`/exports/${id}/problems`, { responseType: 'blob', timeout: BULK_TRANSFER_TIMEOUT_MS });
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const m = cd.match(/filename="?([^";]+)"?/);
    return { blob: r.data as Blob, fileName: m?.[1] || 'problem-rows.xlsx' };
  },

  download: async (id: string, fallbackName = 'download.xlsx'): Promise<{ blob: Blob; fileName: string }> => {
    const r = await api.get(`/exports/${id}/download`, {
      responseType: 'blob', timeout: BULK_TRANSFER_TIMEOUT_MS,
    });
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const m = cd.match(/filename="?([^";]+)"?/);
    return { blob: r.data as Blob, fileName: m?.[1] || fallbackName };
  },

  /**
   * A signed, two-minute link the BROWSER downloads from directly — no bearer
   * header, no 30 MB blob in page memory, no object URL to revoke too early.
   * The server returns the path relative to the API version base; the absolute
   * URL is built here from the base every other call already uses.
   */
  downloadLink: async (id: string): Promise<{ url: string; fileName: string | null; fileSize: number | null; expiresAt: string }> => {
    const r = await api.post(`/exports/${id}/download-link`);
    const d = r.data?.data ?? r.data;
    return { url: apiDownloadUrl(d.path), fileName: d.file_name ?? null, fileSize: d.file_size ?? null, expiresAt: d.expires_at };
  },

  retry: async (id: string): Promise<DataJob> => {
    const r = await api.post(`/exports/${id}/retry`);
    return r.data?.data ?? r.data;
  },

  remove: async (id: string): Promise<void> => { await api.delete(`/exports/${id}`); },
};

/** What the Inventory tiles state — one query, ledger-preferred figures. */
export interface InventoryHealth {
  skus: number;
  active_skus: number;
  units_on_hand: string;
  units_legacy: string;
  units_batched: string;
  out_of_stock: number;
  low_stock: number;
  not_ledgered: number;
  batch_tracked: number;
  needs_reconciling: number;
  over_batched: number;
  expired_units: string;
  expired_skus: number;
  expiring_90d_skus: number;
  /** The store's running-low line `low_stock` counts at or under (`stockPolicy.lowStockAt`). */
  low_stock_at?: number;
  /** 'simple' = one figure per SKU (the `batches` module off); 'batches' = lots. */
  stock_mode?: 'batches' | 'simple';
}

export const inventoryAPI = {
  list: async (params?: {
    page?: number; limit?: number; search?: string;
    lowStock?: boolean; outOfStock?: boolean;
    /** SKUs whose stock figures disagree — the reconciliation queue. */
    mismatch?: boolean;
    expiringDays?: number;
    /** Attach each row's lots (the batches it is made of), fetched in one query. */
    includeLots?: boolean;
  }) => {
    const response = await api.get('/inventory', { params });
    return response.data;
  },
  /** Counts + accurate unit totals for the page's tiles. */
  health: async (): Promise<InventoryHealth> => {
    const response = await api.get('/inventory/health');
    return response.data?.data ?? response.data;
  },
  /** Everything about one SKU in ONE call — reconciliation, lots, movements, ledger chain. */
  detail: async (variationId: string) => {
    const response = await api.get(`/inventory/${variationId}/detail`);
    return response.data?.data ?? response.data;
  },
  /**
   * Move a SKU's loose stock by a DELTA (never an absolute): the server locks
   * the SKU and applies it to the figure it trusts at that moment, so a sale in
   * between is never overwritten. `reason_type` is the same closed list as
   * updateStock's.
   */
  adjust: async (data: {
    variation_id: string; product_id: string; qty_delta: number;
    reason_type?: string; notes?: string; reference?: string;
  }) => {
    const response = await api.post('/inventory/adjust', data);
    return response.data?.data ?? response.data;
  },
  /** Verify every SKU's stock-ledger chain in one pass (the monitor's I17, on demand). */
  verifyLedgerChain: async () => {
    const response = await api.get('/inventory/ledger-chain/verify');
    return response.data?.data ?? response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/inventory/${id}`);
    return response.data;
  },
  /**
   * Set a SKU's total. `reason_type` says WHY (count, damage, expiry, loss,
   * received, returned, adjustment) — it becomes the ledger entry's movement
   * type; `reason` is the free-text note beside it.
   */
  updateStock: async (id: string, data: { stock?: number; variationIndex?: number; variationStock?: number; reason?: string; reason_type?: string }) => {
    const response = await api.put(`/inventory/${id}`, data);
    return response.data;
  },
  bulkUpdate: async (updates: Array<{ productId: string; stock: number }>) => {
    const response = await api.post('/inventory/bulk-update', { updates });
    return response.data;
  },
  getLowStock: async (threshold?: number) => {
    const response = await api.get('/inventory/low-stock', { params: { threshold } });
    return response.data;
  },
  getHistory: async (productId: string) => {
    const response = await api.get(`/inventory/${productId}/history`);
    return response.data;
  },
  getValuation: async () => {
    const response = await api.get('/inventory/valuation');
    return response.data;
  },
  exportExcel: async (search?: string) => {
    // The full catalogue is ~31MB / 44k rows. Without its own timeout this ran
    // on the 120s instance default while every other bulk call here passed
    // 600s — the asymmetry behind "unable to export inventory".
    const response = await api.get('/inventory/export', {
      params: search ? { search } : {},
      responseType: 'blob',
      timeout: BULK_TRANSFER_TIMEOUT_MS,
    });
    return response.data as Blob;
  },
  downloadTemplate: async () => {
    const response = await api.get('/inventory/template', { responseType: 'blob' });
    return response.data as Blob;
  },
  /**
   * SEND ANY SHEET — the one import door.
   *
   * The server reads the header row, names the sheet and hands the file to that
   * sheet's own importer, so an inventory file dropped on the Batches page (or
   * the other way round) is applied instead of refused. Over ~300 rows it
   * answers 202 with a job and the sheet is applied in the background: that is
   * what stops a full-catalogue import dying at Cloudflare's 100s ceiling while
   * the server carries on and quietly changes the figures minutes later.
   *
   * The long timeout still matters — a 30MB body has to finish uploading, and a
   * small sheet is still applied inside the request.
   */
  importAny: async (file: File, params?: Record<string, any>): Promise<ImportResponse> => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post('/inventory/import/any', form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
      ...(params ? { params } : {}),
    });
    return (response.data?.data ?? response.data) as ImportResponse;
  },
  /** The SKU sheet's own door. Kept for callers that know what they are sending. */
  importExcel: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    // A full-catalog re-import (this endpoint's own GET /export round-trip)
    // measured ~350s for 44,130 rows against the real cluster (backend/db/
    // queries/inventory.ts applyInventoryImport) — the instance default 120s
    // would spuriously time out a legitimate full-catalog import that the
    // server is still correctly completing in the background.
    const response = await api.post('/inventory/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
    });
    return response.data;
  },

  // ── Batch-wise (one row per SKU x batch, each batch with its OWN printed MRP).
  //    A different sheet from the four above — see backend routes/inventory.ts.
  exportBatches: async (opts?: {
    search?: string; includeUnbatched?: boolean; nearExpiryDays?: number;
    /** Blank rows per SKU that has no batches yet — one product, several lots. */
    blankRowsPerSku?: number;
  }) => {
    const response = await api.get('/inventory/batches/export', {
      params: {
        ...(opts?.search ? { search: opts.search } : {}),
        ...(opts?.includeUnbatched ? { includeUnbatched: 'true' } : {}),
        ...(opts?.nearExpiryDays !== undefined ? { nearExpiryDays: opts.nearExpiryDays } : {}),
        ...(opts?.blankRowsPerSku && opts.blankRowsPerSku > 1
          ? { blankRowsPerSku: opts.blankRowsPerSku } : {}),
      },
      responseType: 'blob',
      // The unbatched seed export walks the whole catalogue (44k SKUs on
      // homeomead) — the same reason importExcel carries its own long timeout.
      timeout: 600000,
    });
    return response.data as Blob;
  },
  downloadBatchTemplate: async () => {
    const response = await api.get('/inventory/batches/template', { responseType: 'blob' });
    return response.data as Blob;
  },
  // Whether a sale is priced from the batch it is served from. Reading is
  // `inventory.read`; writing is `settings.manage` (it moves money).
  getBatchPricing: async () => {
    const r = await api.get('/inventory/batch-pricing');
    return r.data?.data ?? r.data;
  },
  setBatchPricing: async (config: { mode: 'off' | 'mrp_only' | 'full'; neverExceedBatchMrp?: boolean }) => {
    const r = await api.put('/inventory/batch-pricing', config);
    return r.data?.data ?? r.data;
  },
  // Market prices sheet (explicit per-market / per-country retail + B2B prices, mig 173).
  getMarkets: async () => {
    const r = await api.get('/settings/markets');
    const v = r.data?.data?.value ?? r.data?.data ?? r.data;
    return v && typeof v === 'object' ? v : null;
  },
  exportMarketPrices: async (opts: { market: string; country?: string; currency?: string; search?: string }) => {
    const response = await api.get('/inventory/market-prices/export', {
      params: { market: opts.market, ...(opts.country ? { country: opts.country } : {}), ...(opts.currency ? { currency: opts.currency } : {}), ...(opts.search ? { search: opts.search } : {}) },
      responseType: 'blob', timeout: 600000,
    });
    return response.data as Blob;
  },
  downloadMarketPricesTemplate: async () => {
    const response = await api.get('/inventory/market-prices/template', { responseType: 'blob' });
    return response.data as Blob;
  },
  importMarketPrices: async (file: File, opts: { market: string; country?: string; currency?: string }) => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post('/inventory/market-prices/import', form, {
      params: { market: opts.market, ...(opts.country ? { country: opts.country } : {}), ...(opts.currency ? { currency: opts.currency } : {}) },
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
    });
    return response.data;
  },
  // Availability sheet (B2B-only SKUs + per-country block/allow rules, mig 174).
  exportAvailability: async (opts: { search?: string } = {}) => {
    const response = await api.get('/inventory/availability/export', {
      params: { ...(opts.search ? { search: opts.search } : {}) }, responseType: 'blob', timeout: 600000,
    });
    return response.data as Blob;
  },
  downloadAvailabilityTemplate: async () => {
    const response = await api.get('/inventory/availability/template', { responseType: 'blob' });
    return response.data as Blob;
  },
  importAvailability: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post('/inventory/availability/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
    });
    return response.data;
  },
  importBatches: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const response = await api.post('/inventory/batches/import', form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 600000,
    });
    return response.data;
  },
};

// ─── BATCHES API (pharma batch/expiry — migrations 032 + 157) ─────────────────
// Batches live under /purchasing because that is where they are born (a GRN
// line); these are the read + edit endpoints the Batches screen drives.
export const batchesAPI = {
  list: async (params?: { nearExpiryDays?: number; variationId?: string; limit?: number }) => {
    const r = await api.get('/purchasing/batches', { params: params ?? {} });
    return r.data?.rows ?? r.data?.data ?? r.data ?? [];
  },
  /** One server page of every lot with stock, and how many match in all (200 a page at most). */
  page: async (params: {
    limit: number; offset: number; search?: string;
    view?: 'expiring' | 'expired' | 'unpriced'; viewDays?: number; sort?: 'expiry' | 'qty' | 'product';
  }): Promise<{ rows: any[]; total: number }> => {
    const r = await api.get('/purchasing/batches', { params });
    const d = r.data ?? {};
    const rows: any[] = d.rows ?? d.data ?? (Array.isArray(d) ? d : []);
    return { rows, total: Number(d.total ?? rows.length) || 0 };
  },
  /** Lots, units, expired, expiring within `days`, priced and stock value over EVERY lot with stock. */
  summary: async (days: number) => {
    const r = await api.get('/purchasing/batches/summary', { params: { days } });
    return r.data?.data ?? r.data;
  },
  get: async (id: string) => {
    const r = await api.get(`/purchasing/batches/${id}`);
    return r.data?.data ?? r.data;
  },
  create: async (data: Record<string, any>) => {
    const r = await api.post('/purchasing/batches', data);
    return r.data?.data ?? r.data;
  },
  /** Details only — prices, dates, identity. Never the quantity (see setQuantity). */
  update: async (id: string, data: Record<string, any>) => {
    const r = await api.patch(`/purchasing/batches/${id}`, data);
    return r.data?.data ?? r.data;
  },
  /**
   * Product -> its variations -> their batches, with WHERE each batch sits.
   * The flat list cannot answer "show me every batch of this product, including
   * its other pack sizes".
   */
  byProduct: async (params?: { search?: string; productId?: string; nearExpiryDays?: number; includeDepleted?: boolean }) => {
    const r = await api.get('/purchasing/batches/by-product', { params: params ?? {} });
    return r.data?.rows ?? r.data?.data ?? r.data ?? [];
  },
  /** Where one batch physically sits, and how much of it is not put away yet. */
  placement: async (id: string) => {
    const r = await api.get(`/purchasing/batches/${id}/placement`);
    return r.data?.data ?? r.data;
  },
  /**
   * Set a lot's quantity. Goes through the stock ledger server-side.
   * `movementType` says WHY — a count (default), damage, expiry write-off or a
   * plain adjustment — and becomes the ledger entry's movement type.
   */
  setQuantity: async (
    id: string, qty: number, reason?: string,
    movementType?: 'cycle_count_correction' | 'damage' | 'expiry_write_off' | 'adjustment',
  ) => {
    const r = await api.put(`/purchasing/batches/${id}/quantity`, {
      qty, ...(reason ? { reason } : {}), ...(movementType ? { movementType } : {}),
    });
    return r.data?.data ?? r.data;
  },
  /**
   * ERP-LOTS-1: stop selling this lot `stopDays` days before it expires; null = the store's
   * window (Settings ▸ Warehouse automation). Answers the lot with `stop_days` / `off_sale`.
   */
  setSellWindow: async (id: string, stopDays: number | null) => {
    const r = await api.put(`/purchasing/batches/${id}/sell-window`, { stop_days: stopDays });
    return r.data?.data ?? r.data;
  },
};

// ─── TAX RULES API ────────────────────────────────────────────────────────────
export const taxRulesAPI = {
  getAll: async () => {
    try {
      const response = await api.get('/tax');
      const raw = response.data;
      const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
      // Normalise PG `id` (UUID) and Mongo `_id` to both fields so consumers work regardless
      return list.map((r: any) => ({
        ...r,
        _id: r._id || r.id || '',
        id:  r.id  || r._id || '',
      }));
    } catch {
      return [];
    }
  },
  create: async (data: any) => {
    const response = await api.post('/tax', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/tax/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/tax/${id}`);
    return response.data;
  },
};

// ─── MANUFACTURERS API ───────────────────────────────────────────────────────
export const manufacturersAPI = {
  getAll: async (params?: { active?: boolean }) => {
    try {
      const response = await api.get('/manufacturers', { params });
      const raw = response.data;
      const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
      return list.map((r: any) => ({ ...r, _id: r._id || r.id || '', id: r.id || r._id || '' }));
    } catch { return []; }
  },
  create: async (data: any) => {
    const response = await api.post('/manufacturers', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/manufacturers/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/manufacturers/${id}`);
    return response.data;
  },
};

// ─── RETURN POLICIES API ─────────────────────────────────────────────────────
export const returnPoliciesAPI = {
  // Return policies CRUD is nested under the tax router: /api/v1/tax/return-policies
  getAll: async (params?: { active?: boolean }) => {
    try {
      const response = await api.get('/tax/return-policies', { params });
      const raw = response.data;
      const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
      return list.map((r: any) => ({ ...r, _id: r._id || r.id || '', id: r.id || r._id || '' }));
    } catch { return []; }
  },
  create: async (data: any) => {
    const response = await api.post('/tax/return-policies', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/tax/return-policies/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/tax/return-policies/${id}`);
    return response.data;
  },
};

// ─── UNIFIED SEARCH API ──────────────────────────────────────────────────────
// The ONE way to search entities server-side (product, category, attribute,
// variation, brand, tag, blog_post, manufacturer…). Min 3 chars. Extend backend
// db/queries/search.ts to add entity types.
export interface SearchResult { id: string; label: string; sublabel?: string; type: string }
export const searchAPI = {
  MIN_LENGTH: 3,
  query: async (type: string, q: string, limit = 10): Promise<SearchResult[]> => {
    if (!q || q.trim().length < 3) return [];
    try {
      const response = await api.get('/search', { params: { type, q: q.trim(), limit } });
      // The response interceptor unwraps {success,data} → response.data IS the
      // array; `response.data.data` was always undefined and search came back
      // empty everywhere it was used.
      const d: any = response.data;
      const data = Array.isArray(d) ? d : d?.data;
      return Array.isArray(data) ? data : [];
    } catch { return []; }
  },
  queryMany: async (types: string[], q: string, limit = 10): Promise<Record<string, SearchResult[]>> => {
    if (!q || q.trim().length < 3) return {};
    try {
      const response = await api.get('/search', { params: { type: types.join(','), q: q.trim(), limit } });
      const d: any = response.data;
      return (d && !Array.isArray(d) && typeof d === 'object' && !('success' in d) ? d : d?.data) || {};
    } catch { return {}; }
  },
};

// ─── PRODUCT CONFIG API (store-vertical compliance sections) ─────────────────
export const productConfigAPI = {
  get: async () => {
    try {
      const response = await api.get('/settings/product-config');
      return response.data?.data || null;
    } catch { return null; }
  },
};

// ─── PAYMENT RULES API ───────────────────────────────────────────────────────
export const paymentRulesAPI = {
  getAll: async () => {
    const response = await api.get('/payment/rules');
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/payment/rules', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/payment/rules/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/payment/rules/${id}`);
    return response.data;
  },
};

// ─── SHIPPING ZONES API ──────────────────────────────────────────────────────
export const shippingZonesAPI = {
  // Admin always sees everything (active + inactive) so it can manage both.
  getAll: async () => {
    const response = await api.get('/shipping/zones', { params: { active: 'false' } });
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/shipping/zones', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/shipping/zones/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/shipping/zones/${id}`);
    return response.data;
  },
  /** A zone's priced methods (its rates), switched-off ones included so they can be switched on again. */
  getMethods: async (zoneId: string): Promise<ShippingMethodRow[]> => {
    const response = await api.get(`/shipping/zones/${zoneId}/methods`, { params: { include_inactive: true } });
    const raw = response.data;
    return Array.isArray(raw) ? raw : (Array.isArray(raw?.data) ? raw.data : []);
  },
  createMethod: async (zoneId: string, data: ShippingMethodInput) => {
    const response = await api.post(`/shipping/zones/${zoneId}/methods`, data);
    return response.data?.data ?? response.data;
  },
  updateMethod: async (methodId: string, data: Partial<ShippingMethodInput>) => {
    const response = await api.put(`/shipping/zones/methods/${methodId}`, data);
    return response.data?.data ?? response.data;
  },
};

/**
 * A zone's rate rule as checkout reads it (commerce `rate_for_method`): `flat` = `base`;
 * `weight` = `base` + `perKg` x weight rounded up to the half kg; `slab` = the first slab whose
 * `uptoGrams` holds the parcel, then `perExtraKg` for each kilogram past the last slab.
 */
export interface ShippingRateConfig {
  type: 'flat' | 'weight' | 'slab';
  base?: number;
  perKg?: number;
  slabs?: Array<{ uptoGrams: number; rate: number }>;
  perExtraKg?: number;
}

export interface ShippingMethodInput {
  name: string;
  type: ShippingRateConfig['type'];
  rate_config: ShippingRateConfig;
  estimated_days_min?: number | null;
  estimated_days_max?: number | null;
  /** Rupees; the order ships free at or above it. */
  free_above?: number | null;
  /** Rupees; the method is offered only from this order value. */
  min_order?: number | null;
  max_weight_grams?: number | null;
  is_active?: boolean;
  sort_order?: number;
}

export interface ShippingMethodRow extends Partial<ShippingMethodInput> {
  id: string;
  zone_id?: string;
}

// ─── PINCODE LOOKUP (India Post, proxied by the backend to avoid browser CORS) ─
// Mirrors the storefront checkout's primary shipping-address lookup
// (useCheckoutAddress.ts) — same `GET /pincode/:pincode` route, same raw
// India Post response shape (an array, `data[0].PostOffice[]`), NOT the
// `{success,data}` envelope every other admin endpoint uses.
export const pincodeLookupAPI = {
  lookup: async (pincode: string) => {
    const response = await api.get(`/pincode/${pincode}`);
    return response.data;
  },
};

// ─── PINCODE ZONES API ───────────────────────────────────────────────────────
export const pincodeZonesAPI = {
  getAll: async (params?: { page?: number; per_page?: number }) => {
    const response = await api.get('/shipping/pincode-zones', { params });
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/shipping/pincode-zones', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/shipping/pincode-zones/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/shipping/pincode-zones/${id}`);
    return response.data;
  },
};

// ─── VARIANT GROUPS API ──────────────────────────────────────────────────────
export const variantGroupsAPI = {
  getAll: async () => {
    const response = await api.get('/variant-groups');
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/variant-groups/${id}`);
    return response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/variant-groups', data);
    return response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/variant-groups/${id}`, data);
    return response.data;
  },
  /** POST /variant-groups/:id/members — { productId, attributeValue?, isDefault? } */
  addMember: async (id: string, data: { productId: string; attributeValue?: string; isDefault?: boolean }) => {
    const response = await api.post(`/variant-groups/${id}/members`, data);
    return response.data;
  },
  /** DELETE /variant-groups/:id/members/:productId — removes the membership only. */
  removeMember: async (id: string, productId: string) => {
    const response = await api.delete(`/variant-groups/${id}/members/${productId}`);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/variant-groups/${id}`);
    return response.data;
  },
};

// ─── SEO API ─────────────────────────────────────────────────────────────────
export const seoAPI = {
  get: async () => {
    const response = await api.get('/seo/settings');
    return response.data;
  },
  update: async (data: any) => {
    const response = await api.put('/seo/settings', data);
    return response.data;
  },
  // ── URL redirects (migration 159/160) ──────────────────────────────────────
  // The response interceptor unwraps {success,data,...} down to `data`, and it
  // runs AFTER any per-request transformResponse — so a `meta` block on the
  // envelope cannot reach a caller here no matter how the request is made. The
  // route still sends group counts in `meta` for other clients; this panel
  // derives them from the rules it already has, and reads the master switch
  // from /seo/redirects/config, whose flag lives INSIDE `data`.
  getRedirects: async (params?: Record<string, any>) => {
    const response = await api.get('/seo/redirects', { params });
    return response.data;
  },
  createRedirect: async (data: Record<string, any>) => {
    const response = await api.post('/seo/redirects', data);
    return response.data;
  },
  updateRedirect: async (id: string, data: Record<string, any>) => {
    const response = await api.put(`/seo/redirects/${id}`, data);
    return response.data;
  },
  // Kept: the pre-159 admin deleted by `from` path. New code deletes by id.
  deleteRedirect: async (from: string) => {
    const response = await api.delete('/seo/redirects', { data: { from } });
    return response.data;
  },
  deleteRedirectById: async (id: string) => {
    const response = await api.delete(`/seo/redirects/${id}`);
    return response.data;
  },
  bulkRedirects: async (body: { action: 'enable' | 'disable' | 'delete'; ids?: string[]; entityType?: string }) => {
    const response = await api.post('/seo/redirects/bulk', body);
    return response.data;
  },
  getRedirectConfig: async () => {
    const response = await api.get('/seo/redirects/config');
    return response.data;
  },
  setRedirectConfig: async (enabled: boolean) => {
    const response = await api.put('/seo/redirects/config', { enabled });
    return response.data;
  },
  testRedirect: async (path: string) => {
    const response = await api.get('/seo/redirects/test', { params: { path } });
    return response.data;
  },
  getSlugHistory: async (params?: Record<string, any>) => {
    const response = await api.get('/seo/slug-history', { params });
    return response.data;
  },
  reconstructSlugChange: async (body: Record<string, any>) => {
    const response = await api.post('/seo/slug-history/reconstruct', body);
    return response.data;
  },
  getRedirectLog: async (params?: Record<string, any>) => {
    const response = await api.get('/seo/redirects/log', { params });
    return response.data;
  },
  getRedirectScore: async (days = 90) => {
    const response = await api.get('/seo/redirects/score', { params: { days } });
    return response.data;
  },
  exportRedirectsCsv: async () => {
    const response = await api.get('/seo/redirects/export.csv', { responseType: 'text', transformResponse: (d) => d });
    return response.data as string;
  },
  redirectsCsvTemplate: async () => {
    const response = await api.get('/seo/redirects/template.csv', { responseType: 'text', transformResponse: (d) => d });
    return response.data as string;
  },
  importRedirectsCsv: async (csv: string) => {
    // Raw (untransformed) so the per-row result survives the envelope unwrap —
    // an import must be able to say WHICH lines failed, not just "ok".
    const response = await api.post('/seo/redirects/import', { csv }, {
      transformResponse: (d) => { try { return JSON.parse(d); } catch { return d; } },
    });
    return response.data as { success: boolean; message: string; data: any };
  },
  // Fetched (not linked directly) so the tenant's x-api-key header resolves the
  // correct store — a bare <a href> would hit the platform API with no tenant context.
  getSitemap: async () => {
    const response = await api.get('/seo/sitemap.xml', { responseType: 'text', transformResponse: (d) => d });
    return response.data as string;
  },
  getRobots: async () => {
    const response = await api.get('/seo/robots.txt', { responseType: 'text', transformResponse: (d) => d });
    return response.data as string;
  },
};

// ─── COMPANIES + BRAND OWNERSHIP (migration 165) ─────────────────────────────
// A company is a `parties` row with `kind='company'` plus its `party_company`
// facet — there is no separate companies table. See backend db/queries/companies.ts.
export const companiesAPI = {
  list: async (params?: { search?: string; role?: string; limit?: number; offset?: number }) => {
    const response = await api.get('/companies', { params });
    return response.data;
  },
  get: async (id: string) => {
    const response = await api.get(`/companies/${id}`);
    return response.data;
  },
  create: async (data: Record<string, any>) => {
    // Raw, so `created` survives the interceptor's unwrap to `data` — the UI has
    // to be able to say "matched an existing company" instead of leaving the
    // user believing they just made a second one (the #228/#230 envelope trap).
    const response = await api.post('/companies', data, {
      transformResponse: (d) => { try { return JSON.parse(d); } catch { return d; } },
    });
    return response.data as { success: boolean; data: any; created: boolean; message: string };
  },
  update: async (id: string, data: Record<string, any>) => {
    const response = await api.put(`/companies/${id}`, data);
    return response.data;
  },
  archive: async (id: string) => {
    const response = await api.delete(`/companies/${id}`);
    return response.data;
  },
};

export const brandLicensesAPI = {
  list: async (brandId: string) => {
    const response = await api.get(`/brands/${brandId}/licenses`);
    return response.data;
  },
  create: async (brandId: string, data: Record<string, any>) => {
    const response = await api.post(`/brands/${brandId}/licenses`, data);
    return response.data;
  },
  update: async (licenseId: string, data: Record<string, any>) => {
    const response = await api.put(`/brands/licenses/${licenseId}`, data);
    return response.data;
  },
  remove: async (licenseId: string) => {
    const response = await api.delete(`/brands/licenses/${licenseId}`);
    return response.data;
  },
};

// ─── PLUGINS API ─────────────────────────────────────────────────────────────
export const pluginsAPI = {
  getAll: async () => {
    const response = await api.get('/plugins');
    return response.data;
  },
  getById: async (id: string) => {
    const response = await api.get(`/plugins/${id}`);
    return response.data;
  },
  install: async (data: { name: string; source?: string }) => {
    const response = await api.post('/plugins', data);
    return response.data;
  },
  toggle: async (id: string, enabled: boolean) => {
    const response = await api.put(`/plugins/${id}/toggle`, { enabled });
    return response.data;
  },
  configure: async (id: string, config: Record<string, any>) => {
    const response = await api.put(`/plugins/${id}/config`, { config });
    return response.data;
  },
  uninstall: async (id: string) => {
    const response = await api.delete(`/plugins/${id}`);
    return response.data;
  },
};

// ─── CONTACTS API (contact-form submissions inbox) ───────────────────────────
export const contactsAPI = {
  getAll: async (params?: { status?: string; is_read?: boolean; limit?: number; offset?: number }) => {
    const response = await api.get('/contact', { params });
    return response.data;
  },
  getStats: async () => {
    const response = await api.get('/contact/stats');
    return response.data?.data ?? response.data ?? null;
  },
  getById: async (id: string) => {
    const response = await api.get(`/contact/${id}`);
    return response.data;
  },
  reply: async (id: string, reply_message: string) => {
    const response = await api.put(`/contact/${id}/reply`, { reply_message });
    return response.data;
  },
  updateStatus: async (id: string, status: 'new' | 'read' | 'replied' | 'closed') => {
    const response = await api.put(`/contact/${id}/status`, { status });
    return response.data;
  },
  /** v2 reads never write: opening a message marks it read with its own PATCH `{is_read: true}`. */
  markRead: async (id: string) => {
    const response = await api.put(`/contact/${id}/status`, { is_read: true });
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/contact/${id}`);
    return response.data;
  },
};

// ─── TRUST BADGES API ────────────────────────────────────────────────────────
export const trustBadgesAPI = {
  // Admin always sees everything (active + inactive) so it can manage both.
  getAll: async () => {
    const response = await api.get('/trust-badges', { params: { active: 'false' } });
    return response.data;
  },
  create: async (data: { title: string; description?: string; image_url?: string; display_order?: number; is_active?: boolean }) => {
    const response = await api.post('/trust-badges', data);
    return response.data;
  },
  update: async (id: string, data: Partial<{ title: string; description: string; image_url: string; display_order: number; is_active: boolean }>) => {
    const response = await api.put(`/trust-badges/${id}`, data);
    return response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/trust-badges/${id}`);
    return response.data;
  },
};

// ─── WALLET API ──────────────────────────────────────────────────────────────
// Store's own prepaid wallet — funds metered services (SMS/WhatsApp/email/
// shipping/AI). Recharging by hand is intentionally not exposed here; only a
// Razorpay top-up. See backend/src/routes/wallet.ts.
export const walletAPI = {
  get: async () => {
    const response = await api.get('/wallet');
    return response.data;
  },
  getTransactions: async (params?: { page?: number; limit?: number; category?: string; direction?: 'credit' | 'debit' }) => {
    const response = await api.get('/wallet/transactions', { params });
    return response.data;
  },
  getPricing: async () => {
    const response = await api.get('/wallet/pricing');
    return response.data;
  },
  createRechargeOrder: async (amount: number) => {
    const response = await api.post('/wallet/recharge/create-order', { amount });
    return response.data;
  },
  verifyRecharge: async (payload: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
    const response = await api.post('/wallet/recharge/verify', payload);
    return response.data;
  },
  /** SHIP-INV-1: the payment receipt of one paid top-up (not a tax invoice). */
  downloadRechargeReceipt: async (id: string): Promise<Blob> => {
    const response = await api.get(`/wallet/recharges/${id}/receipt.pdf`, { responseType: 'blob', timeout: 120000 });
    return response.data;
  },
  getRecharges: async () => {
    const response = await api.get('/wallet/recharges');
    return response.data;
  },
  /** DASH-2JAN: what the wallet spent and took in over store days `from` to `to` (both inclusive), by category and day. */
  getSpend: async (params: { from?: string; to?: string }) => {
    const response = await api.get('/wallet/spend', { params });
    return response.data;
  },
};

export const packagesAPI = {
  getAll: async () => {
    const response = await api.get('/packages');
    return response.data;
  },
};

export const bannersAPI = {
  getAll: async (params?: { active?: boolean; location?: string }) => {
    const response = await api.get('/banners', { params });
    return response.data?.data || response.data || [];
  },
  getById: async (id: string) => {
    const response = await api.get(`/banners/${id}`);
    return response.data?.data || response.data;
  },
  create: async (data: any) => {
    const response = await api.post('/banners', data);
    return response.data?.data || response.data;
  },
  update: async (id: string, data: any) => {
    const response = await api.put(`/banners/${id}`, data);
    return response.data?.data || response.data;
  },
  delete: async (id: string) => {
    const response = await api.delete(`/banners/${id}`);
    return response.data;
  },
};

export interface ChannelProfile { ships: string; note?: string | null; asks: ChannelAsk[] }
export interface ChannelWord { value: string; words: string }
export interface ChannelFulfilment {
  profile: ChannelProfile; source: string; marketplace?: boolean;
  steps: ChannelWord[]; kinds: ChannelWord[]; roles: ChannelWord[];
}

/** One setting of a channel's daily files, drawn as the server sends it. */
export interface ChannelFileSetting {
  key: string; label: string; hint?: string; kind: string; group?: string; group_label?: string;
  options?: Array<string | ChannelWord> | null; min?: number | null; max?: number | null;
  value?: string | number | boolean | null; default?: string | number | boolean | null; source: string;
}
export interface ChannelFileSettings { fields: ChannelFileSetting[] }

/** The extension of a stock file answered without a name, from its content type. */
function extensionOf(contentType: unknown) {
  const type = String(contentType ?? '');
  return type.includes('zip') ? 'zip' : type.includes('csv') ? 'csv' : 'xlsx';
}

// ── Multi-Channel Sync (marketplaces + catalog feeds) ─────────────────────────
export const channelsAPI = {
  // Platforms the super admin has enabled for this store
  getPlatforms: async (strict = false) => {
    try { const r = await api.get('/channels/platforms'); return r.data?.data ?? r.data ?? []; }
    catch (e: any) { if (strict) throw e; safeError(e); return []; }
  },
  // Connections
  getConnections: async (strict = false) => {
    try { const r = await api.get('/channels/connections'); return r.data?.data ?? r.data ?? []; }
    catch (e: any) { if (strict) throw e; safeError(e); return []; }
  },
  getConnection: async (id: string) => {
    const r = await api.get(`/channels/connections/${id}`); return r.data?.data;
  },
  createConnection: async (payload: any) => {
    const r = await api.post('/channels/connections', payload); return r.data?.data;
  },
  updateConnection: async (id: string, payload: any) => {
    const r = await api.put(`/channels/connections/${id}`, payload); return r.data?.data;
  },
  deleteConnection: async (id: string) => {
    const r = await api.delete(`/channels/connections/${id}`); return r.data;
  },
  getFulfilment: async (id: string) => {
    const r = await api.get(`/channels/connections/${id}/fulfilment`); return r.data as ChannelFulfilment;
  },
  // Both answer the fresh view, so no second read is needed.
  saveFulfilment: async (id: string, profile: ChannelProfile) => {
    const r = await api.put(`/channels/connections/${id}/fulfilment`, { profile }); return r.data as ChannelFulfilment;
  },
  resetFulfilment: async (id: string) => {
    const r = await api.delete(`/channels/connections/${id}/fulfilment`); return r.data as ChannelFulfilment;
  },
  // CHANNEL-MONEY-2JAN B: amounts stay the wire's `{minor, currency}`, so a save writes back the currency it read.
  getCosts: async (id: string) => {
    const r = await api.get(`/channels/connections/${id}/costs`); return r.data as ChannelCostsView;
  },
  saveCosts: async (id: string, costs: ChannelCosts) => {
    const r = await api.put(`/channels/connections/${id}/costs`, { costs }); return r.data as ChannelCostsView;
  },
  removeCosts: async (id: string) => {
    const r = await api.delete(`/channels/connections/${id}/costs`); return r.data as ChannelCostsView;
  },
  testConnection: async (id: string) => {
    const r = await api.post(`/channels/connections/${id}/test`); return r.data?.data;
  },
  syncNow: async (id: string) => {
    const r = await api.post(`/channels/connections/${id}/sync`); return r.data?.data;
  },
  rotateFeedToken: async (id: string) => {
    const r = await api.post(`/channels/connections/${id}/feed-token`); return r.data?.data;
  },
  autoMap: async (connectionId: string) => {
    const r = await api.post(`/channels/connections/${connectionId}/auto-map`); return r.data;
  },
  // Mappings
  getMappings: async (params?: { channelId?: string; productId?: string; variationId?: string; search?: string; is_active?: boolean; limit?: number; offset?: number }, strict = false) => {
    try {
      const r = await api.get('/channels/mappings', { params });
      const rows = r.data?.data ?? r.data;
      if (!Array.isArray(rows)) throw new Error('Invalid mapping response.');
      return { data: rows, total: Number(r.data?.total ?? r.data?.data?.total ?? rows.length) };
    } catch (e: any) { if (strict) throw e; safeError(e); return { data: [], total: 0 }; }
  },
  createMapping: async (payload: any) => {
    const r = await api.post('/channels/mappings', payload); return r.data?.data;
  },
  updateMapping: async (id: string, payload: any) => {
    const r = await api.put(`/channels/mappings/${id}`, payload); return r.data?.data;
  },
  deleteMapping: async (id: string) => {
    const r = await api.delete(`/channels/mappings/${id}`); return r.data;
  },
  /** TATA-FLOW-1: set which SKUs are active on the channel from the marketplace's own list. dry_run true changes nothing. */
  setActiveList: async (channelId: string, codes: string[], dryRun: boolean) => {
    const r = await api.post(`/channels/${channelId}/mappings/active-list`, { codes, dry_run: dryRun }, { timeout: 300000 });
    return r.data?.data ?? r.data;
  },
  /** MKT-FILES-22DEC: map the channel's SKUs from its own product list (HealthMug). dry_run true changes nothing. */
  mappingsFromList: async (channelId: string, file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append('file', file);
    form.append('dry_run', String(dryRun));
    const r = await api.post(`/channels/${channelId}/mappings/from-list`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 300000,
    });
    return r.data?.data ?? r.data;
  },
  bulkMappings: async (mappings: any[]) => {
    const r = await api.post('/channels/mappings/bulk', { mappings }); return r.data;
  },
  // Logs
  getLogs: async (params?: { channelId?: string; limit?: number }, strict = false) => {
    try { const r = await api.get('/channels/logs', { params }); return r.data?.data ?? r.data ?? []; }
    catch (e: any) { if (strict) throw e; safeError(e); return []; }
  },
  // ── Custom channels + Excel import ─────────────────────────────────────────
  createCustomChannel: async (name: string, notes?: string) => {
    const r = await api.post('/channels/custom', { name, notes }); return r.data?.data ?? r.data;
  },
  // Step 1: read columns + sample rows + auto-guess + saved match
  importPreview: async (channelId: string, file: File, purpose: 'inventory' | 'orders') => {
    const form = new FormData();
    form.append('file', file);
    form.append('purpose', purpose);
    const r = await api.post(`/channels/${channelId}/import/preview`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data?.data ?? r.data;
  },
  // Step 2: apply (dryRun=true → preview counts only; false → writes + saves match)
  importApply: async (
    channelId: string, file: File,
    opts: {
      purpose: 'inventory' | 'orders'; mapping: Record<string, string>; mode: 'set' | 'adjust'; dryRun: boolean;
      /** Default 'atomic' = all-or-nothing (server rejects the file with 422). */
      writeMode?: 'atomic' | 'partial';
    },
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('purpose', opts.purpose);
    form.append('mode', opts.mode);
    form.append('dryRun', String(opts.dryRun));
    form.append('mapping', JSON.stringify(opts.mapping));
    // An order file here goes to the register only; real orders are made on the Daily file page (importOrders).
    // The server's default for a channel whose file config creates orders is the real-order path.
    if (opts.purpose === 'orders') form.append('createOrders', 'false');
    // `mode` in the body is the inventory set/adjust switch, so the write mode
    // travels in the query string.
    const qs = opts.writeMode === 'partial' ? '?mode=partial' : '';
    const r = await api.post(`/channels/${channelId}/import/apply${qs}`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    return r.data?.data ?? r.data;
  },
  importHistory: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/import/history`);
    const history = r.data?.data ?? r.data;
    if (!Array.isArray(history) || history.some((row: any) => row?.channel_id !== channelId))
      throw new Error('Invalid import history for this channel.');
    return history;
  },
  channelOrders: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/orders`);
    const history = r.data?.data ?? r.data;
    if (!Array.isArray(history) || history.some((row: any) => row?.channel_id !== channelId))
      throw new Error('Invalid register history for this channel.');
    return history;
  },

  // ── File-based channels: the daily file (WS-F) ─────────────────────────────
  /** Everything the daily screen needs to describe one channel, in one call. */
  mappedStock: async (channelId: string): Promise<string> => {
    const r = await api.get(`/channels/${channelId}/mapped-stock`, { responseType: 'blob', timeout: 300000 });
    if (!(r.data instanceof Blob) || !r.data.size || !/csv|zip/.test(r.data.type))
      throw new Error('No channel stock CSV received. Check the channel and try again.');
    if (!r.data.type.includes('zip')) return r.data.text();
    // Above the channel's row limit the stock comes as numbered CSV parts in one zip: read them as one file.
    let parts: Record<string, Uint8Array>;
    try {
      parts = unzipSync(new Uint8Array(await r.data.arrayBuffer()));
    } catch {
      throw new Error('The file could not be opened. Download it again.');
    }
    return joinCsvParts(Object.keys(parts).sort().map((name) => new TextDecoder().decode(parts[name])));
  },
  getFileSettings: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/file-settings`); return r.data as ChannelFileSettings;
  },
  saveFileSettings: async (channelId: string, values: Record<string, string | number | boolean | null>) => {
    const r = await api.put(`/channels/${channelId}/file-settings`, { values }); return r.data as ChannelFileSettings;
  },
  /** The stock file's rows with no HSN or GST rate of their own, as a CSV. */
  stockFileGaps: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/export/inventory-gaps`, { responseType: 'blob', timeout: 300000 });
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? 'stock-file-gaps.csv';
    return { blob: r.data as Blob, fileName: name };
  },
  fileConfig: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/file-config`);
    return r.data?.data ?? r.data;
  },
  /**
   * Upload today's order file and CREATE real orders.
   * `dryRun` returns the plan (which orders, which are already ours, which SKUs
   * are unknown) without writing anything.
   */
  importOrders: async (
    channelId: string, file: File,
    opts: { mapping: Record<string, string>; dryRun: boolean },
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('purpose', 'orders');
    form.append('createOrders', 'true');
    form.append('dryRun', String(opts.dryRun));
    form.append('mapping', JSON.stringify(opts.mapping));
    const r = await api.post(`/channels/${channelId}/import/apply`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: 300000,
    });
    return r.data?.data ?? r.data;
  },
  /** Ask for today's stock file in the marketplace's own layout. */
  requestInventoryFile: async (
    channelId: string, opts: { format?: 'xlsx' | 'csv'; onlyMapped?: boolean; includeZero?: boolean } = {},
  ) => {
    const r = await api.post(`/channels/${channelId}/export/inventory`, opts, {
      // A store whose database has no download queue yet gets the bytes back
      // directly, so this call must be able to receive either shape.
      responseType: 'arraybuffer', timeout: 300000, validateStatus: () => true,
    });
    const isJson = String(r.headers?.['content-type'] ?? '').includes('application/json');
    if (isJson) {
      const text = new TextDecoder().decode(r.data as ArrayBuffer);
      const parsed = JSON.parse(text || '{}');
      if (r.status >= 400) throw new Error(parsed?.message || 'The stock file could not be produced.');
      return { queued: true, job: parsed?.data?.job ?? null };
    }
    if (r.status >= 400) throw new Error('The stock file could not be produced.');
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1]
      ?? `channel-inventory.${extensionOf(r.headers?.['content-type'])}`;
    return { queued: false, blob: new Blob([r.data as ArrayBuffer]), fileName: name };
  },
  /**
   * MKT-FILES-22DEC: the channel's own product list in, the same file out with our stock (HealthMug).
   * `stockFromListSummary` answers the counts only; `stockFromListFile` the CSV itself.
   */
  stockFromListSummary: async (channelId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    const r = await api.post(`/channels/${channelId}/export/inventory-from-list`, form, {
      params: { summary: true }, headers: { 'Content-Type': 'multipart/form-data' }, timeout: 300000,
    });
    return r.data?.data ?? r.data;
  },
  stockFromListFile: async (channelId: string, file: File, fallbackName: string) => {
    const form = new FormData();
    form.append('file', file);
    const r = await api.post(`/channels/${channelId}/export/inventory-from-list`, form, {
      params: { summary: false }, headers: { 'Content-Type': 'multipart/form-data' }, responseType: 'blob', timeout: 300000,
    });
    if (!(r.data instanceof Blob) || !r.data.size) throw new Error('No stock file came back. Check the product list and try again.');
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? `${fallbackName}.${extensionOf(r.data.type)}`;
    return { blob: r.data as Blob, fileName: name };
  },
  /** A one-row sample in the marketplace's own stock layout, to check the columns before the first real file. */
  inventoryTemplate: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/export/template`, { responseType: 'blob', timeout: 120000 });
    const cd = String(r.headers?.['content-disposition'] ?? '');
    const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? 'channel-sample.xlsx';
    return { blob: r.data as Blob, fileName: name };
  },
  /** The files already produced for this channel. */
  exportHistory: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/export/history`);
    const history = r.data?.data ?? r.data;
    if (!Array.isArray(history?.rows))
      throw new Error('Invalid stock file history for this channel.');
    return history;
  },
  /** The orders this channel's files have produced. */
  orderDocuments: async (channelId: string) => {
    const r = await api.get(`/channels/${channelId}/order-documents`);
    const history = r.data?.data ?? r.data;
    if (!Array.isArray(history?.rows) || history.rows.some((row: any) => row?.channel_id !== channelId))
      throw new Error('Invalid order history for this channel.');
    return history;
  },
};

// ── Per-channel availability allocation ("virtual bins", migration 090) ───────
export const channelAllocationAPI = {
  getConfig: async () => {
    const r = await api.get('/channel-allocations/config');
    const value = r.data?.data ?? r.data;
    if (typeof value?.enabled !== 'boolean') throw new Error('Stock allocation settings unavailable.');
    return value;
  },
  setEnabled: async (enabled: boolean) => {
    const r = await api.put('/channel-allocations/config', { enabled }); return r.data?.data;
  },
  list: async (params?: { channelId?: string; variationId?: string; activeOnly?: boolean }) => {
    const r = await api.get('/channel-allocations', { params });
    const rows = r.data?.data ?? r.data;
    if (!Array.isArray(rows)) throw new Error('Could not check existing stock limits.');
    return rows;
  },
  // Live "who gets what" for one SKU (accepts a SKU string or a variation id).
  preview: async (skuOrId: string) => {
    const isUuid = UUID_RE.test(skuOrId);
    const r = await api.get('/channel-allocations/preview', { params: isUuid ? { variationId: skuOrId } : { sku: skuOrId } });
    return r.data?.data;
  },
  save: async (payload: { channel_id: string; variation_id: string; cap_units?: number | null; cap_pct?: number | null; priority?: number; active?: boolean; notes?: string; channel_code?: string; product_id?: string }) => {
    const r = await api.post('/channel-allocations', payload); return r.data?.data;
  },
  update: async (id: string, payload: Record<string, any>) => {
    const r = await api.put(`/channel-allocations/${id}`, payload); return r.data?.data;
  },
  remove: async (id: string) => {
    const r = await api.delete(`/channel-allocations/${id}`); return r.data;
  },
};

// ─── SETTINGS CENTER (registry-driven) ──────────────────────────────────────
// ONE read (every setting the caller may see, with effective values, options,
// canWrite) and ONE validated merging write per key — backend/src/services/
// settingsCenter.ts. Body of update = { fieldPath: value } using the registry's
// dotted paths; the server refuses unknown paths and enforces ranges/options.
export const settingsRegistryAPI = {
  get: async () => {
    const response = await api.get('/settings/registry');
    return response.data;
  },
  /** One definition of that read (its fields with their defaults, the store's value, canWrite), or null when
   *  the caller may not see it or this server has no such key. Errors propagate (the read needs settings.read). */
  definition: async (key: string): Promise<any | null> => {
    const d: any = await settingsRegistryAPI.get();
    const reg = d?.definitions ? d : (d?.data ?? d?.center ?? d);
    return (reg?.definitions ?? []).find((x: any) => x?.key === key) ?? null;
  },
  update: async (key: string, patch: Record<string, any>) => {
    const response = await api.put(`/settings/registry/${encodeURIComponent(key)}`, patch);
    return response.data;
  },
};

/**
 * DOCUMENT KERNEL (migration 156) — invoices, proformas and credit notes that
 * are NOT orders. One API object for the admin's accounting desk; the Books
 * panel talks to the same routes through its own kit.
 *
 * Money in and out is RUPEES on the wire and PAISE (`*_minor`, as strings) in
 * every total the server sends back — the browser never adds tax up itself
 * (`preview` is the live rail the composer reads).
 */
export interface DocumentLineDraft {
  description: string;
  item_kind?: string;
  item_ref?: string | null;
  /** HSN (goods) or SAC (services). */
  tax_code?: string | null;
  quantity: number | string;
  unit?: string | null;
  unit_price?: number | string;
  discount?: number | string;
  tax_rate?: number | string | null;
  batch_number?: string | null;
  expiry_date?: string | null;
}

export interface DocumentDraft {
  kind: string;
  document_date?: string;
  due_date?: string | null;
  party_kind?: string;
  party_ref?: string | null;
  party: {
    name?: string; company?: string; gstin?: string | null; email?: string; phone?: string;
    address?: { line1?: string; line2?: string; city?: string; state?: string; pincode?: string; country?: string };
  };
  place_of_supply?: string | null;
  tax_inclusive?: boolean;
  lines: DocumentLineDraft[];
  notes?: string | null;
  terms?: string | null;
}

// The admin interceptor unwraps {success,data}; `payload` reads both shapes.
import { payload } from '@/lib/unwrap';

export const documentsAPI = {
  /** Kinds, statuses and sorts this store may raise — drives the filter chips. */
  meta: async () => payload(await api.get('/documents/kinds')),

  list: async (params: Record<string, any> = {}) => {
    // The interceptor unwraps {success,data,total} to the array and keeps
    // `total` on it as a non-enumerable property; `payload` reads either shape.
    const r = await api.get('/documents', { params });
    const rows = payload<any[]>(r);
    const arr = Array.isArray(rows) ? rows : [];
    return { rows: arr, total: Number((rows as any)?.total ?? (r.data as any)?.total ?? arr.length) };
  },
  get: async (id: string) => payload(await api.get(`/documents/${id}`)),

  /** The number the next issue WOULD take. A preview: nothing is reserved. */
  nextNumber: async (kind: string, date?: string) =>
    payload(await api.get('/documents/next-number', { params: { kind, date } })),

  /** Server-computed totals for a form in progress. The one derivation. */
  preview: async (draft: DocumentDraft) => payload(await api.post('/documents/preview', draft)),

  /** What this party was last charged for each thing (issued/paid invoices only). */
  lastRates: async (partyRef: string) =>
    payload(await api.get('/documents/last-rates', { params: { party_ref: partyRef } })) ?? [],

  create: async (draft: DocumentDraft) => payload(await api.post('/documents', draft)),
  update: async (id: string, draft: DocumentDraft) => payload(await api.put(`/documents/${id}`, draft)),
  issue: async (id: string, body: Record<string, any> = {}) => payload(await api.post(`/documents/${id}/issue`, body)),
  cancel: async (id: string, reason?: string) => payload(await api.post(`/documents/${id}/cancel`, { reason })),
  markPaid: async (id: string, body: Record<string, any> = {}) => payload(await api.post(`/documents/${id}/paid`, body)),
  send: async (id: string, body: Record<string, any> = {}) => payload(await api.post(`/documents/${id}/send`, body)),
  /** What the Send dialog prefills and what could stop a send — reads only. */
  sendOptions: async (id: string) => payload(await api.get(`/documents/${id}/send-options`)),
  /**
   * Every hub dispatch recorded against this document. (The route's `sends`
   * sibling does not survive the interceptor's unwrap — read `doc.meta.sends`
   * off the document itself for the document's own send log.)
   */
  dispatches: async (id: string): Promise<any[]> => {
    const rows = payload<any[]>(await api.get(`/documents/${id}/dispatches`));
    return Array.isArray(rows) ? rows : [];
  },
  creditNote: async (id: string, body: Record<string, any>) => payload(await api.post(`/documents/${id}/credit-note`, body)),
  /** Proforma → the real tax invoice, carrying its lines. `issue: true` numbers it now. */
  convert: async (id: string, body: { documentDate?: string; issue?: boolean } = {}) =>
    payload(await api.post(`/documents/${id}/convert`, body)),

  pdf: async (id: string): Promise<Blob> =>
    (await api.get(`/documents/${id}/pdf`, { responseType: 'blob' })).data as Blob,
};

/* ──────────────────────────────────────────────────────────────────────────
 * SALES DESK (lane T1) — the invoicing composer's own calls.
 *
 * Appended, never woven into the objects above: three lanes append to this
 * file at once and a reformatted block is a merge conflict nobody can read.
 * ────────────────────────────────────────────────────────────────────────── */

/** One line as the SERVER priced it — every figure on the composer comes from here. */
export interface ManualOrderPreviewLine {
  erp_managed?: boolean;
  product_id: string;
  variation_id?: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  /** MRP of the pack, as the catalogue holds it. */
  mrp?: number | string | null;
  /** What this line is actually charged, per unit. */
  price: number | string;
  /** The rate the price book resolved before any override on this line. */
  listed_price?: number | null;
  /** Retail unit price — what a non-B2B buyer would pay. */
  retail_price?: number | string | null;
  /** Which rule set the price: retail · tier · slab_* · contract · manual … */
  price_source?: string | null;
  attributes?: Record<string, any> | null;
  /** Resolved variation-first from the catalogue, never typed. */
  catalog_hsn?: string | null;
  catalog_tax_rate?: number | null;
  /** The lot FEFO will serve this line from. */
  fefo_batch_number?: string | null;
  fefo_expiry_date?: string | null;
  fefo_qty_on_hand?: number | null;
  /** How far below the resolved rate this line is being sold, in %. */
  effective_discount_pct?: number;
}

export interface ManualOrderPreview {
  erp_tiers?: string[];
  items: ManualOrderPreviewLine[];
  subtotal: number;
  discount: number;
  shipping_cost: number;
  cod_fee: number;
  tax: number;
  total: number;
  gst: any;
  scope: 'retail' | 'b2b';
  place_of_supply: string;
  b2b: any;
  sales_channel: string;
  commission: { tier: string | null; reason: string; evidence?: any };
  /**
   * The stock rule's verdict on these lines, read only (commerce service/orders/stock_gate.rs `desk_preview`).
   * `orderable` false is exactly what Create would refuse now; Create's own gate still decides.
   * Absent on an older server and on the Books channel.
   */
  stock?: ManualOrderStock | null;
  saved: false;
}

/** One line the stock rule measured short (`asked` more than `available`). */
export interface ManualOrderShortLine {
  product_id?: string | null;
  variation_id?: string | null;
  sku?: string | null;
  name: string;
  asked: number;
  available: number;
}

export interface ManualOrderStock {
  orderable: boolean;
  /** The store sells beyond its stock (backorder on): short lines ship later. */
  backorder: boolean;
  backorder_note?: string | null;
  /** The words Create would refuse with, when it would. */
  message?: string | null;
  short: ManualOrderShortLine[];
  /** Lines of a product with several packs that name none of them. */
  unresolved: Array<{ product_id?: string | null; sku?: string | null; name: string; asked: number }>;
}

/** A line resolved out of an uploaded order sheet, ready for the basket. */
export interface SheetResolvedLine {
  productId: string;
  variationId?: string;
  sku: string;
  name: string;
  mrp?: number;
  price: number;
  stock?: number;
  attributes?: Record<string, any>;
  quantity: number;
  unitPrice?: number;
  discountPercent?: number;
  /** Which row(s) of the spreadsheet became this line. */
  sheetLines: number[];
}

export const salesAPI = {
  /**
   * WHAT THIS ORDER WOULD COST — and it writes nothing.
   *
   * The composer never adds money up in the browser: it sends the basket here
   * on every change and renders the answer. Same body as `createManual`, same
   * `priceStaffOrder` behind it, so the figure on screen is the figure that
   * will be charged (docs/CHECKOUT_LOGIC.md §0).
   */
  previewManualOrder: async (payload: Record<string, any>): Promise<ManualOrderPreview> => {
    const r = await api.post('/orders/manual/preview', payload);
    return (r.data?.data ?? r.data) as ManualOrderPreview;
  },

  /** The four columns of the bulk-add sheet, with what each one does. */
  orderSheetColumns: async (): Promise<Array<{ header: string; required: boolean; help: string }>> => {
    const r = await api.get('/orders/manual/lines/sheet-columns');
    return (r.data?.data ?? r.data)?.columns ?? [];
  },

  /**
   * Turn an uploaded .xlsx/.csv into basket lines. Resolves only — the prices
   * still come from the preview above. A SKU that does not exist comes back in
   * `problems` with its spreadsheet line number; it is never dropped.
   */
  orderLinesFromSheet: async (file: File): Promise<{
    lines: SheetResolvedLine[];
    problems: Array<{ line: number; sku: string; reason: string }>;
    read: number; matched: number; headers: string[];
  }> => {
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) throw Error('Choose an .xlsx, .xls or .csv file.');
    if (!file.size || file.size > 8 * 1024 * 1024) throw Error('Choose a non-empty sheet up to 8 MB.');
    const r = await api.post('/orders/manual/lines/from-sheet', file);
    return r.data?.data ?? r.data;
  },
};

export default api;

// ─── MESSAGE TEMPLATES (docs/MESSAGE_TEMPLATES_PLAN.md §2/§3/§5 — lane M-C) ──
// One catalogue of every message every product sends: Growcord's own default
// per channel (code, backend/src/config/messageTemplates/) and this store's
// override (comms_template_versions → sms_templates). The server RESOLVES which
// layer a send will use; this client only carries the answer.
export type MsgChannel = 'email' | 'sms' | 'whatsapp' | 'push';
export type MsgKind = 'authentication' | 'update' | 'marketing';
export type MsgLayerSource = 'store_version' | 'store_sms' | 'growcord_default' | 'none';

export interface MsgVariable { key: string; description: string; example: string }
export interface MsgTemplateDef {
  key: string; product: string; event: string; kind: MsgKind; audience: string;
  title: string; description: string; trigger: string;
  variables: MsgVariable[]; channels: MsgChannel[]; defaultOrder: MsgChannel[];
  requiresOtp?: boolean; legacy?: true;
  email?: { subject: string; preheader?: string; template: string; cta?: { label: string; urlVar: string } };
  sms?: { body: string; encoding: 'gsm7' | 'ucs2'; dlt: { header: 'GRWCRD' | 'STORE'; templateId?: string; registered: boolean } };
  whatsapp?: {
    name: string; category: 'AUTHENTICATION' | 'UTILITY' | 'MARKETING'; language: string;
    header?: { type: 'TEXT' | 'IMAGE' | 'DOCUMENT'; text?: string };
    body: string; bodyVars: string[]; footer?: string;
    buttons?: Array<{ type: 'URL' | 'QUICK_REPLY'; text: string; url?: string }>;
    sample: string[]; preview: string;
  };
  push?: { title: string; body: string; url?: string };
}
export interface MsgResolvedLayer {
  source: MsgLayerSource;
  approvalStatus?: string | null;
  approvalDetail?: string | null;
  providerRef?: string | null;
  version?: number | null;
  /** The store's own body/subject when the layer is a store override. */
  body?: string | null;
  subject?: string | null;
  components?: any[];
  isActive?: boolean;
  /** SMS only: which DLT header the store's text is registered under, if known. */
  registeredUnder?: 'GRWCRD' | 'STORE' | null;
  /** The key the store's row is stored under (bare legacy or namespaced). */
  templateKey?: string | null;
}
export interface MsgCatalogueEntry { def: MsgTemplateDef; resolved: Partial<Record<MsgChannel, MsgResolvedLayer>> }
export interface MsgCatalogueProduct { product: string; label?: string; enabled?: boolean; count?: number }
export interface MsgCatalogue {
  products: MsgCatalogueProduct[];
  entries: MsgCatalogueEntry[];
  /** Does this store have its own registered DLT header (gate G-M5)? */
  smsOwnHeader?: boolean;
  /** Why the SMS signature is fixed at -GROWCORD, when it is. */
  smsSignatureReason?: string;
  /** The store's resolved layout, as far as the catalogue reports it. */
  layout?: { source?: string; brandName?: string; smsSignature?: string } | null;
  /** Catalogue entries the server dropped as invalid (shown, never hidden). */
  issues?: Array<{ key: string; level: string; message: string }>;
  /** Set by THIS client when the catalogue route is not on the backend yet. */
  degraded?: string;
}
export interface MsgPreview {
  subject?: string | null; html?: string | null; text?: string | null;
  components?: any[]; provider_ref?: string | null; providerRef?: string | null; approval?: any;
  layoutSource?: 'store' | 'store_identity' | 'product' | 'growcord';
  bodySource?: string;
  /** Placeholders the example values did not supply — left visible, never blanked. */
  missing?: string[];
  /** Why a real send would SKIP this channel although words exist (e.g. SMS not DLT-registered). */
  blocked?: string | null;
  error?: string;
}
export interface MsgTestSendResult { ok: boolean; message: string; dispatchId?: string | null; status?: string | null; to?: string | null }

const msgStatus = (e: any): number | undefined => e?.response?.status;
const msgError = (e: any, fallback: string): string =>
  e?.response?.data?.message || e?.response?.data?.error?.message || e?.message || fallback;

const msgLayerFromLegacy = (s: unknown): MsgLayerSource =>
  s === 'comms_version' || s === 'store_version' ? 'store_version'
    : s === 'sms_templates' || s === 'store_sms' ? 'store_sms'
      : s === 'catalog' || s === 'growcord_default' ? 'growcord_default' : 'none';

/**
 * The catalogue route's wire shape → the page's. The server sends each entry as
 * the def itself plus `layers: { [channel]: { source, template_key, version,
 * approval_status, provider_ref, is_active } }`; products as `{ product, events }`;
 * the store's layout as `{ source, brandName, smsSignature }`.
 */
function msgNormaliseCatalogue(d: any): MsgCatalogue {
  const entries: MsgCatalogueEntry[] = (Array.isArray(d.entries) ? d.entries : []).map((raw: any) => {
    if (raw?.def) return raw as MsgCatalogueEntry;
    const { layers, ...def } = raw ?? {};
    const resolved: MsgCatalogueEntry['resolved'] = {};
    for (const [ch, l] of Object.entries<any>(layers ?? {})) {
      resolved[ch as MsgChannel] = {
        source: msgLayerFromLegacy(l?.source), version: l?.version ?? null,
        approvalStatus: l?.approval_status ?? l?.approvalStatus ?? null,
        approvalDetail: l?.approval_detail ?? null,
        providerRef: l?.provider_ref ?? l?.providerRef ?? null,
        isActive: l?.is_active !== false, templateKey: l?.template_key ?? null,
        registeredUnder: l?.registered_under ?? l?.registeredUnder ?? null,
      };
    }
    return { def: def as MsgTemplateDef, resolved };
  });
  const products: MsgCatalogueProduct[] = (Array.isArray(d.products) ? d.products : []).map((p: any) =>
    typeof p === 'string' ? { product: p } : { product: p.product, label: p.label, enabled: p.enabled, count: p.count ?? p.events });
  // G-M5: the store may set its own SMS signature only with its own registered DLT header.
  const own = d.smsSignatureEditable ?? d.smsOwnHeader ?? d.layout?.hasOwnDltHeader;
  return {
    products, entries,
    // Until the route says so outright, a store signature other than Growcord's
    // can only exist when the store registered its own DLT header (gate G-M5).
    smsOwnHeader: typeof own === 'boolean' ? own
      : (typeof d.layout?.smsSignature === 'string' ? d.layout.smsSignature.trim() !== '-GROWCORD' : undefined),
    layout: d.layout ?? null,
    smsSignatureReason: typeof d.smsSignatureReason === 'string' ? d.smsSignatureReason : undefined,
    issues: Array.isArray(d.issues) ? d.issues : [],
  };
}

export const messageTemplatesAPI = {
  /**
   * `GET /comms/templates/catalogue?product=` — every def + the layer each of
   * its channels resolves to for THIS store. When the route is not on the
   * backend yet (404) this rebuilds the Commerce rows from the pre-catalogue
   * `/comms/templates?channel=` listing and says so in `degraded` — the page
   * states it rather than inventing the other products.
   */
  catalogue: async (product?: string): Promise<MsgCatalogue> => {
    try {
      const r = await api.get('/comms/templates/catalogue', { params: product ? { product } : {} });
      const d = payload<any>(r) ?? {};
      return msgNormaliseCatalogue(d);
    } catch (e: any) {
      if (msgStatus(e) !== 404) throw e;
      return messageTemplatesAPI.legacyCatalogue();
    }
  },

  /** Fallback: the pre-catalogue registry, commerce only, SMS + WhatsApp. */
  legacyCatalogue: async (): Promise<MsgCatalogue> => {
    const byKey = new Map<string, MsgCatalogueEntry>();
    for (const channel of ['sms', 'whatsapp'] as const) {
      let rows: any[] = [];
      try { const r = await api.get('/comms/templates', { params: { channel } }); rows = payload<any[]>(r) ?? []; } catch { rows = []; }
      for (const row of Array.isArray(rows) ? rows : []) {
        const event = String(row.template_key ?? '');
        if (!event) continue;
        // The key stays the BARE legacy key here: a backend without the
        // catalogue resolves bare keys only, so a version saved under
        // `commerce.<event>` would be a row no send ever reads.
        const key = event;
        const existing = byKey.get(key);
        const e: MsgCatalogueEntry = existing ?? {
          def: {
            key, product: 'commerce', event: event.replace(/^commerce\./, ''),
            kind: row.category === 'authentication' ? 'authentication' : row.category === 'marketing' ? 'marketing' : 'update',
            audience: 'customer', title: row.name || event, description: row.description || '', trigger: '',
            variables: (row.variables ?? []).map((v: string) => ({ key: String(v), description: '', example: '' })),
            channels: [], defaultOrder: [], requiresOtp: !!row.requires_otp,
          },
          resolved: {},
        };
        const src = msgLayerFromLegacy(row.source);
        e.def.channels.push(channel);
        const defaultBody = src === 'growcord_default' ? String(row.body ?? '') : '';
        if (channel === 'sms') e.def.sms = { body: defaultBody, encoding: 'gsm7', dlt: { header: 'GRWCRD', registered: false } };
        if (channel === 'whatsapp') e.def.whatsapp = { name: row.provider_ref || event, category: 'UTILITY', language: 'en', body: defaultBody, bodyVars: [], sample: [], preview: defaultBody };
        e.resolved[channel] = {
          source: src, approvalStatus: row.approval_status, approvalDetail: row.approval_detail,
          providerRef: row.provider_ref, version: row.version,
          body: src === 'growcord_default' ? null : row.body, subject: row.subject, components: row.components, isActive: row.is_active,
        };
        byKey.set(key, e);
      }
    }
    return {
      products: [{ product: 'commerce', label: 'Commerce', enabled: true }],
      entries: [...byKey.values()],
      degraded: 'This backend does not carry the full message catalogue yet, so only the store’s Commerce SMS and WhatsApp messages are listed. Email, push and the other products appear once it is updated.',
    };
  },

  /**
   * Rendered by the SERVER, inside the store's layout or Growcord's. A `draft`
   * previews unsaved text; without one it renders what a send would use now.
   */
  preview: async (p: { key: string; channel: MsgChannel; layout: 'store' | 'growcord'; draft?: { subject?: string; body?: string; components?: any[] } }): Promise<MsgPreview> => {
    const params = { key: p.key, channel: p.channel, layout: p.layout };
    if (p.draft) {
      try {
        // Unsaved words: the server renders them (`bodySource: 'draft'`) and writes nothing.
        const r = await api.post('/comms/templates/preview', { ...params, body: p.draft.body, subject: p.draft.subject, components: p.draft.components });
        return payload<MsgPreview>(r);
      } catch (e: any) {
        if (msgStatus(e) !== 404 && msgStatus(e) !== 405) throw e;
      }
    }
    const r = await api.get('/comms/templates/preview', { params });
    return payload<MsgPreview>(r);
  },

  /** The server sends to the CALLER's own email/phone — never a typed recipient. */
  testSend: async (key: string, channel: MsgChannel): Promise<MsgTestSendResult> => {
    try {
      const r = await api.post('/comms/templates/test-send', { key, channel });
      const d = payload<any>(r) ?? {};
      // The hub's own words: `detail` (plain, owner-safe), else its error / skip reason.
      const ok = d.ok !== false && !['failed', 'skipped', 'refused', 'deferred'].includes(String(d.status ?? ''));
      const words = d.detail || d.error || (d.skipped ? `Not sent: ${String(d.skipped).replace(/_/g, ' ')}` : '') || d.message;
      return { ok, message: words || (ok ? 'Sent.' : 'Not sent.'), dispatchId: d.dispatchId ?? d.dispatch_id ?? null, status: d.status ?? null, to: d.to ?? null };
    } catch (e: any) {
      return { ok: false, message: msgError(e, 'The test send was refused.') };
    }
  },

  /** Drop this store's override on one channel: sends fall back to Growcord's default. */
  revert: async (key: string, channel: MsgChannel) => {
    const r = await api.post(`/comms/templates/${encodeURIComponent(key)}/revert`, { channel });
    return payload<any>(r);
  },

  /** Save = a NEW version (existing route). `category` is never sent — the server derives it. */
  saveVersion: async (key: string, body: { channel: MsgChannel; subject?: string | null; body?: string | null; components?: any[]; variables?: string[]; providerRef?: string | null; activate?: boolean; name?: string | null }) => {
    const r = await api.put(`/comms/templates/${encodeURIComponent(key)}`, body);
    return payload<any>(r);
  },

  /**
   * One channel's rows from the hub registry (`GET /comms/templates`): the
   * store's own words live here (the catalogue route reports the layer, not
   * the text). Matched to an entry by `catalog_key`, else `template_key`.
   */
  channelRows: async (channel: MsgChannel): Promise<any[]> => {
    const r = await api.get('/comms/templates', { params: { channel } });
    const d = payload<any>(r);
    return Array.isArray(d) ? d : [];
  },

  versions: async (key: string, channel: MsgChannel): Promise<any[]> => {
    const r = await api.get(`/comms/templates/${encodeURIComponent(key)}/versions`, { params: { channel } });
    const d = payload<any>(r);
    return Array.isArray(d) ? d : [];
  },

  syncApproval: async (channel: MsgChannel) => {
    const r = await api.post('/comms/templates/sync-approval', { channel });
    return payload<any>(r);
  },

  /** DLT CSV (sms) or Meta payloads (whatsapp) — a file, downloaded as-is. */
  registrations: async (channel: 'sms' | 'whatsapp'): Promise<Blob> => {
    const r = await api.get('/comms/templates/registrations', { params: { channel }, responseType: 'blob' });
    return r.data as Blob;
  },
};
