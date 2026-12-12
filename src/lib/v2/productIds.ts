/**
 * Issuing product ids, step by step (INTL-ADMIN-3, program INTL-3; contract: growcord-rs `docs/PORT_NOTES/REG-2.md`
 * section 2 and `apps/commerce/core/src/api/registry_mint.rs`). One typed call per route; nothing else in the admin talks to
 * these routes. All of them are on the operating (home) store, need a person who reaches every store of the organisation,
 * read with `products.read` and write with `products.manage`, and take `store_id` (body or query).
 *
 *   POST /org/registry/staging/seed                   preview what the catalogue would stage; `apply` writes it
 *   GET  /org/registry/overview                       counts, the groups with their makers, the mint switch, the register (INTL-IDS-1)
 *   GET  /org/registry/strata/{n}/state               where a group stands: sample, report, trial run, issue run, blocking list (INTL-IDS-1)
 *   GET  /org/registry/samples/{round}                a sample round and its rows, paged by position, filter judged (INTL-IDS-1)
 *   GET  /org/registry/staging                        staged rows, 50 a page, by group or maker, else rows no group holds; filters status, potency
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
  /** The group (1 to 8) the row's maker is in; none when no group holds it. */
  stratum?: number | null;
  /** `staged`, `left_out`, `issued` (a preview row: `proposal`). */
  status_word?: string;
  /** The catalogue label named a potency the keys do not hold. */
  potency_unread?: boolean;
}
export interface StagingPage { store_id: string; rows: StagedRow[]; next_after: string | null; matching?: number }
export type StatusFilter = 'staged' | 'left_out' | 'issued';
export interface StagingQuery { stratum?: number; brand_id?: string; after?: string; status?: StatusFilter; potency?: 'unread' }
export interface SeedAnswer { store_id: string; applied: boolean; read: number; written: number; preview: StagedRow[] }

/** A failing example in words (`example_rows`, the order of `examples`); null where the failure is the group's as a whole. */
export interface ExampleRow {
  variation_id: string;
  staged: boolean;
  status_word?: string;
  stratum?: number | null;
  brand: string | null;
  remedy: string | null;
  form?: string | null;
  potency?: IdPotency | null;
  pack?: IdPack | null;
  potency_unread?: boolean;
}
export interface GateResult { gate: string; rule: string; passed: boolean; failing: number; examples: string[]; example_rows?: Array<ExampleRow | null>;
  /** The failure is the group's as a whole, not a row's (optional: sent by a later server). */
  whole_group?: boolean;
  /** What to do next, while the check fails (optional: sent by a later server). */
  fix?: string }
export interface SampleState { size: number; reviewed: number; errors: number; same_content: boolean }
export interface GatesAnswer {
  store_id: string;
  stratum: number;
  rows: number;
  /** Rows that are staged, not left out or issued (optional: sent by a later server). */
  staged?: number;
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
/** A problem of a batch; a newer server carries `family_key` (null when it names no family) on every one. */
export interface MintProblem { variation_id?: string | null; family_key?: string | null; code: string; message: string }
/** The answer of closing a stuck run: always `failed`, with what is left to issue now. */
export interface CloseRunAnswer { store_id: string; stratum: number; run_id: string; state: string; counts: MintCounts }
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
export interface MakerState { brand_id: string | null; name: string | null; pilot: boolean; note: string | null; staged: number; left_out: number; issued: number }
export interface GroupOverview { stratum: number; staged: number; left_out: number; issued: number; makers: MakerState[] }
export interface Overview {
  store_id: string;
  active_packs: number;
  staged: number;
  left_out: number;
  issued: number;
  to_stage: number;
  groups: GroupOverview[];
  ungrouped: MakerState[];
  ungrouped_truncated: boolean;
  mint_switch_on: boolean;
  register_ready: boolean;
}
export interface SampleHead {
  round_id: string;
  /** `open`, `passed`, `failed` or `superseded`. */
  status: string;
  drawn_at: string | null;
  size: number;
  ok: number;
  error: number;
  not_judged: number;
  covers_keys_now: boolean;
}
export interface ReportHead { report_id: string; signed_by: string; signed_at: string | null; passed: boolean; covers_keys_now: boolean }
export interface RunHead {
  run_id: string;
  /** `minting` (call again to continue), `done` or `failed`. */
  state: string;
  started_at: string | null;
  finished_at: string | null;
  counts: MintCounts | null;
  error: string | null;
  covers_keys_now: boolean;
}
/** What a real issue still lacks: `register_not_ready`, `switch_off`, `live_run_on_other_keys`, `no_passed_report`, `no_dry_run`. */
export interface Blocking { code: string; message: string }
export interface GroupState {
  store_id: string;
  stratum: number;
  content_sha256: string;
  rows: number;
  /** Rows that are staged, not left out or issued (optional: sent by a later server). */
  staged?: number;
  gates_passed: boolean;
  gates_failing: string[];
  counts_now: MintCounts;
  sample: SampleHead | null;
  report: ReportHead | null;
  trial_run: RunHead | null;
  mint_run: RunHead | null;
  mint_switch_on: boolean;
  register_ready: boolean;
  blocking: Blocking[];
}
export interface SampleRow {
  position: number;
  variation_id: string;
  words: ExampleRow;
  verdict: 'ok' | 'error' | null;
  note: string | null;
  reviewed_at: string | null;
}
export interface SampleRound extends Omit<SampleHead, 'covers_keys_now'> {
  store_id: string;
  stratum: number;
  matching: number;
  rows: SampleRow[];
  next_after: number | null;
}
export type JudgedFilter = 'yes' | 'no';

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

/** True when the server says this part is not set up yet (a code the server sends, never its words). */
export function idsNotSetUp(err: unknown): boolean {
  return notReadyCode(refusalOf(err).code);
}

/** True when the server does not serve the route (an older server): the screens say it arrives with the next update. */
export const idsNotServed = (err: unknown): boolean => isNotServed(err);

/** The `why` the server gives a refusal that has a calm meaning: `another_issue_call_running` or `ids_being_issued`. */
export const refusedWhy = (err: unknown): string => String(refusalOf(err).details.why ?? '');

/**
 * A batch stopped on a problem of the server's own (a row changed during the run, the call could not confirm it holds the
 * run, an id the register holds under other details). A newer server sends these with the refusal code and `family_key` null.
 * The ordinary problems of a batch (a pack that already holds a different id, a refusal of the register's port) carry a family name,
 * and an older server's problems for that code have no such key, so neither stops the loop. No text is read.
 */
export const stopProblem = (p: MintProblem): boolean => p.code === 'commerce.registry_mint_refused' && 'family_key' in p && p.family_key === null;

/** A batch ended on a problem that only means "not set up yet" (by code). Every other refusal is shown in the server's words. */
export function problemsNotReady(p: MintProblem[]): boolean {
  return p.length > 0 && p.every((x) => notReadyCode(x.code));
}

/* ── the calls ───────────────────────────────────────────────────────────── */

export const productIdsApi = {
  overview: (storeId: string) => call<Overview>('GET', `${BASE}/overview`, { params: { store_id: storeId } }),
  state: (storeId: string, stratum: number) => call<GroupState>('GET', `${BASE}/strata/${stratum}/state`, { params: { store_id: storeId } }),
  sampleRows: (storeId: string, round: string, q: { after?: number; judged?: JudgedFilter } = {}) =>
    call<SampleRound>('GET', `${BASE}/samples/${encodeURIComponent(round)}`, { params: { store_id: storeId, ...q } }),
  seed: (storeId: string, b: { limit?: number; brand_ids?: string[]; apply?: boolean }) =>
    call<SeedAnswer>('POST', `${BASE}/staging/seed`, { data: { store_id: storeId, ...b } }),
  /** `stratum` or `brand_id` narrows; neither answers the rows no group holds. */
  staging: (storeId: string, q: StagingQuery = {}) =>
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
  /** Ends a group's run that is stuck because its rows changed (a newer server). The reason is 10 to 300 characters. */
  closeRun: (storeId: string, stratum: number, reason: string) =>
    call<CloseRunAnswer>('POST', `${BASE}/strata/${stratum}/close-run`, { data: { store_id: storeId, reason } }),
  /** One batch of the real issue; the same call again continues it. */
  issue: (storeId: string, stratum: number, backupRef: string, limit = MINT_BATCH_DEFAULT) =>
    call<MintAnswer>('POST', `${BASE}/strata/${stratum}/mint`, { data: { store_id: storeId, dry_run: false, backup_ref: backupRef, limit } }),
};
