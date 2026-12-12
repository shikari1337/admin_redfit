/**
 * Issuing product ids, step by step (INTL-ADMIN-3, program INTL-3; contract: growcord-rs `docs/PORT_NOTES/REG-2.md`
 * section 2 and `apps/commerce/core/src/api/registry_mint.rs`). One typed call per route; nothing else in the admin talks to
 * these routes. All of them are on the operating (home) store, need a person who reaches every store of the organisation,
 * read with `products.read` and write with `products.manage`, and take `store_id` (body or query).
 *
 *   POST /org/registry/staging/seed                   preview what the catalogue would stage; `apply` writes it
 *   GET  /org/registry/staging                        staged rows, 50 a page, by group or maker, else rows no group holds
 *   PUT  /org/registry/staging/{variation_id}         a person's keys for one row, on the row version read
 *   POST /org/registry/staging/{variation_id}/exclude leave a row out, with a reason
 *   PUT  /org/registry/strata/{brand_id}              put a maker in one of the groups 1 to 8
 *   GET  /org/registry/strata/{n}/gates               the ten checks of a group now
 *   POST /org/registry/strata/{n}/sample              draw the sample (replaces an open one)
 *   POST /org/registry/samples/{round}/items/{row}    the verdict on one sampled row
 *   POST /org/registry/strata/{n}/report              sign the report
 *   POST /org/registry/strata/{n}/mint                trial run (default) or issue, in batches
 * The server calls a group a "stratum"; the screens say "group".
 */
import { call } from './org';
import { isNotServed } from './erp';
import { refusalOf } from './productFacts';

const BASE = '/api/v2/commerce/org/registry';

/** Limits the server states (registry_mint.rs, domain/registry_mint.rs). */
export const SEED_DEFAULT = 500;
export const SEED_MAX = 2000;
export const MINT_BATCH_DEFAULT = 200;
export const MINT_BATCH_MAX = 500;
export const GROUPS_MAX = 8;
export const SAMPLE_SIZE = 300;
export const STAGING_PAGE = 50;
export const REASON_RULE = { min: 10, max: 300 } as const;
export const BACKUP_RULE = { min: 10, max: 300 } as const;
export const NOTE_MAX = 300;
export const VERDICT_NOTE_MAX = 500;
export const SIGNER_MAX = 200;

/* ── shapes ──────────────────────────────────────────────────────────────── */

export interface IdPotency { scale: string; value: string }
export interface IdPack { quantity: string; unit: string }
export interface RowKeys {
  brand_id: string | null;
  brand: string | null;
  remedy: string | null;
  form: string | null;
  potency: IdPotency | null;
  pack: IdPack | null;
  gtin: string | null;
  hsn: string | null;
  dims?: unknown;
}
export interface StagedRow {
  variation_id: string;
  product_id: string;
  /** `staged`, `excluded` or `minted`. */
  status: string;
  row_version: number;
  keys: RowKeys;
  family_key: string | null;
  item_key: string | null;
  gpid: string | null;
  family_gpid: string | null;
}
export interface StagingPage { store_id: string; rows: StagedRow[]; next_after: string | null }
export interface SeedAnswer { store_id: string; applied: boolean; read: number; written: number; preview: StagedRow[] }

export interface GateResult { gate: string; rule: string; passed: boolean; failing: number; examples: string[] }
export interface SampleState { size: number; reviewed: number; errors: number; same_content: boolean }
export interface GatesAnswer {
  store_id: string;
  stratum: number;
  rows: number;
  content_sha256: string;
  passed: boolean;
  gates: GateResult[];
  sample: { round_id: string; content_sha256: string; state: SampleState } | null;
  report_id: string | null;
}
export interface SampleAnswer { store_id: string; stratum: number; round_id: string; content_sha256: string; variation_ids: string[] }
export interface ReportAnswer { store_id: string; stratum: number; report_id: string; passed: boolean; content_sha256: string; body_sha256: string }
export interface MintCounts {
  families?: number; families_minted?: number; items?: number; items_minted?: number; items_to_mint?: number;
}
export interface MintProblem { variation_id?: string | null; family_key?: string | null; code: string; message: string }
export interface MintAnswer {
  store_id: string;
  stratum: number;
  run_id: string;
  /** `dry_run` or `mint`. */
  mode: string;
  /** `done`, `minting` (call again) or `failed`. */
  state: string;
  content_sha256: string;
  counts: MintCounts;
  minted_now: number;
  problems: MintProblem[];
}
export interface DoneAnswer { store_id: string; changed: boolean; row_version: number | null }

/** The body of a row edit: the server needs maker, remedy and form every time; potency and pack only when keyed. */
export interface RowEdit {
  row_version: number;
  brand: string;
  remedy: string;
  form: string;
  potency?: IdPotency;
  pack?: IdPack;
  gtin?: string;
  hsn?: string;
}

/* ── reading a refusal ───────────────────────────────────────────────────── */

/** Codes that mean the register or the store's tables are not set up yet (calm, never an error). */
const NOT_READY = ['commerce.registry_mint_unavailable', 'registry.not_provisioned', 'module.port_not_wired', 'commerce.port_not_wired'];
export const notReadyCode = (code: string): boolean => NOT_READY.includes(code);

/** True when the server says this part is not set up yet, or does not serve the route. */
export function idsNotSetUp(err: unknown): boolean {
  return notReadyCode(refusalOf(err).code) || isNotServed(err);
}

/** The server's refusal for a step whose rule says "Minting is off" (the switch is the owner's, an environment line). */
export function mintingSwitchedOff(err: unknown): boolean {
  const r = refusalOf(err);
  return r.code === 'commerce.registry_mint_refused' && /minting is off/i.test(r.message);
}

/** The refusal of a row that changed since it was read (409, the server's own words). */
export function rowChanged(err: unknown): boolean {
  const r = refusalOf(err);
  return r.code === 'commerce.registry_mint_refused' && /changed since it was read|not staged any more/i.test(r.message);
}

/** A batch ended on a problem every later call would repeat (the registry is not set up): the problems say so. */
export function problemsNotReady(p: MintProblem[]): boolean {
  return p.length > 0 && p.every((x) => notReadyCode(x.code) || x.code.startsWith('registry.'));
}

/* ── the calls ───────────────────────────────────────────────────────────── */

export const productIdsApi = {
  seed: (storeId: string, b: { limit?: number; brand_ids?: string[]; apply?: boolean }) =>
    call<SeedAnswer>('POST', `${BASE}/staging/seed`, { data: { store_id: storeId, ...b } }),
  /** `stratum` or `brand_id` narrows; neither answers the rows no group holds. */
  staging: (storeId: string, q: { stratum?: number; brand_id?: string; after?: string } = {}) =>
    call<StagingPage>('GET', `${BASE}/staging`, { params: { store_id: storeId, ...q } }),
  edit: (storeId: string, variationId: string, b: RowEdit) =>
    call<DoneAnswer>('PUT', `${BASE}/staging/${encodeURIComponent(variationId)}`, { data: { store_id: storeId, ...b } }),
  exclude: (storeId: string, variationId: string, reason: string) =>
    call<DoneAnswer>('POST', `${BASE}/staging/${encodeURIComponent(variationId)}/exclude`, { data: { store_id: storeId, reason } }),
  setGroup: (storeId: string, brandId: string, b: { stratum: number; pilot: boolean; note?: string }) =>
    call<DoneAnswer>('PUT', `${BASE}/strata/${encodeURIComponent(brandId)}`, { data: { store_id: storeId, ...b } }),
  gates: (storeId: string, stratum: number) =>
    call<GatesAnswer>('GET', `${BASE}/strata/${stratum}/gates`, { params: { store_id: storeId } }),
  draw: (storeId: string, stratum: number) =>
    call<SampleAnswer>('POST', `${BASE}/strata/${stratum}/sample`, { data: { store_id: storeId } }),
  verdict: (storeId: string, round: string, variationId: string, b: { verdict: 'ok' | 'error'; note?: string }) =>
    call<DoneAnswer>('POST', `${BASE}/samples/${encodeURIComponent(round)}/items/${encodeURIComponent(variationId)}`, { data: { store_id: storeId, ...b } }),
  sign: (storeId: string, stratum: number, signerName: string) =>
    call<ReportAnswer>('POST', `${BASE}/strata/${stratum}/report`, { data: { store_id: storeId, signer_name: signerName } }),
  /** A trial run (the default): nothing is issued. */
  trial: (storeId: string, stratum: number) =>
    call<MintAnswer>('POST', `${BASE}/strata/${stratum}/mint`, { data: { store_id: storeId, dry_run: true } }),
  /** One batch of the real issue; the same call again continues it. */
  issue: (storeId: string, stratum: number, backupRef: string, limit = MINT_BATCH_DEFAULT) =>
    call<MintAnswer>('POST', `${BASE}/strata/${stratum}/mint`, { data: { store_id: storeId, dry_run: false, backup_ref: backupRef, limit } }),
};
