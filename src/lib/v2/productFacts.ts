/**
 * Product facts for sale abroad, keyed by two people (INTL-ADMIN-2 part 1, program INTL-3; contract: growcord-rs
 * `docs/PORT_NOTES/INTL-FACTS-1.md`, final). One typed call per route; nothing else in the admin talks to these routes.
 *
 * Commerce (`/api/v2/commerce/org/registry`, the operating store, a person, `products.manage`, `store_id` required):
 *   GET  /fact-groups            groups of one maker's remedy, form and pack, with counts   (registry_mint.rs fact_groups)
 *   GET  /fact-groups/packs      one group's packs, paged by `cursor`                       (fact_packs)
 *   GET  /fact-groups/proposal   starting values from the catalogue, never from a model     (fact_proposal)
 *   POST /projection/accept      accept pushed facts in this store, 1 to 500 packs          (accept many)
 * Registry (`/api/v2/registry`, `products.manage`, a person):
 *   POST /org/fact-batches                 the first key: 1 to 100 packs of one family, one facts body, a named pharmacist
 *   GET  /org/fact-batches?status=         batches, newest first, at most 50, no items inside
 *   GET  /org/fact-batches/{id}            one batch with its items' identity
 *   POST /org/fact-batches/{id}/confirm    the second key: the ten gate facts typed again, with the batch's hash
 *   POST /org/fact-batches/{id}/discard    closes the batch; a reason of 3 to 500 characters
 * Until the product register is set up on the server, every registry route answers 503 (`registry.not_provisioned`).
 */
import { call } from './org';
import { isNotServed } from './erp';

const COMMERCE = '/api/v2/commerce/org/registry';
const REGISTRY = '/api/v2/registry/org/fact-batches';

/** The most packs one batch holds (`BATCH_GPIDS_MAX`) and one bulk accept takes (`ACCEPT_MANY_MAX`). */
export const BATCH_PACKS_MAX = 100;
export const ACCEPT_PACKS_MAX = 500;
/** The discard reason and the first key's note lengths (client/batches.rs). */
export const DISCARD_REASON = { min: 3, max: 500 } as const;
export const NOTE_MAX = 500;

/* ── shapes ──────────────────────────────────────────────────────────────── */

export interface FactGroup {
  brand_id: string | null;
  brand: string | null;
  remedy: string | null;
  remedy_key: string;
  form: string | null;
  pack_quantity: string | null;
  pack_unit: string | null;
  packs: number;
  minted: number;
  with_accepted_facts: number;
  with_pending_facts: number;
  with_no_facts: number;
}
/** The makers of the WHOLE filtered set of groups (INTL-FACTS-2); absent on the first contract. */
export interface FactMaker { brand_id: string; name: string | null }
export interface FactGroups {
  store_id: string; groups: FactGroup[]; next_skip: number | null;
  makers?: FactMaker[]; makers_truncated?: boolean;
}
/** `facts=` filter of the groups read (INTL-FACTS-2): groups holding a pack in that state. */
export type GroupsFactsFilter = 'pending' | 'accepted' | 'none';

export type PackFacts = 'none' | 'pending' | 'accepted';
export interface FactPack {
  variation_id: string;
  gpid: string | null;
  remedy: string | null;
  potency_scale: string | null;
  potency_value: string | null;
  pack_quantity: string | null;
  pack_unit: string | null;
  facts: PackFacts | string;
  facts_version: number | null;
  pending_version: number | null;
}
export interface FactPacks { store_id: string; packs: FactPack[]; next_cursor: string | null }

export interface FactField { field: string; value: string | null; source: 'catalogue' | 'rule' | 'empty' | string; note: string }
/** A fact the group's packs already hold (INTL-FACTS-2 `already_held`); `value` only when all agree and it is not a label fact. */
export interface FactHeld { field: string; source: string; held: boolean; packs_holding: number; value?: unknown }
export interface FactProposal {
  already_held?: FactHeld[];
  store_id: string;
  packs: number;
  facts: Record<string, unknown>;
  fields: FactField[];
  typed_from_the_label: string[];
}

/** What identifies one group in the three group reads. */
export interface GroupKey {
  brand_id?: string | null;
  remedy_key: string;
  form?: string | null;
  pack_quantity?: string | null;
  pack_unit?: string | null;
}

export interface AcceptItem { gpid: string; version: number }
export interface AcceptedItem { gpid: string; version: number; accepted: boolean; code: string; message: string | null }
export interface AcceptResult { accepted: number; refused: number; items: AcceptedItem[] }

export interface BatchItem {
  gpid: string;
  item: { gpid: string; brand: string; remedy: string; form: string; potency: string | null; pack: string | null } | null;
}
export interface FactBatch {
  id: string;
  status: 'awaiting_second_key' | 'published' | 'discarded' | string;
  body: Record<string, unknown>;
  body_sha256: string;
  pharmacist: { name: string; registration: string };
  first_user: string;
  /** The gate facts the second person types again (names only). Present from INTL-FACTS-2, which also takes their values out of `body`. */
  gate_facts_held?: string[];
  /** Sent by INTL-FACTS-2 for the signed-in person. */
  confirmed_by_you?: boolean;
  /** Sent by the server once it knows the signed-in person keyed the batch; absent today (never guessed from an id). */
  keyed_by_you?: boolean;
  created_at: string;
  note: string | null;
  item_count: number;
  gpids: string[];
  items: BatchItem[];
  second_user: string | null;
  closed_at: string | null;
  discard_reason: string | null;
}

/** The facts body a first key sends: only what the person filled in; text for decimals, whole numbers, true or false. */
export type FactsBody = Record<string, string | number | boolean>;

/** The second key: the gate facts typed again, in the confirm body's own names. */
export type SecondKey = Record<string, string | number | boolean>;

/* ── reading a refusal ───────────────────────────────────────────────────── */

export interface Refusal {
  status: number | undefined;
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/** What the server answered a failed call with (status, code, its own words, details). */
export function refusalOf(err: unknown): Refusal {
  const e = err as { response?: { status?: number; data?: { code?: string; message?: string; details?: Record<string, unknown> } }; message?: string };
  const data = e?.response?.data;
  return { status: e?.response?.status, code: String(data?.code ?? ''), message: String(data?.message ?? e?.message ?? ''), details: data?.details ?? {} };
}

/** The code the registry answers (503) while its database is not configured on this server (registry errors.rs NOT_PROVISIONED). */
export const REGISTER_NOT_PROVISIONED = 'registry.not_provisioned';

/** True only when the server says the product register is not set up (or the route is not served). Any other 503 is an outage. */
export function registerNotSetUp(err: unknown): boolean {
  return refusalOf(err).code === REGISTER_NOT_PROVISIONED || isNotServed(err);
}

/** True when the call did not get a real answer (no reply, or a 502, 503 or 504 that is not "not set up"): nothing typed is lost; try again. */
export function lostConnection(err: unknown): boolean {
  if (registerNotSetUp(err)) return false;
  const r = refusalOf(err);
  // A quota refusal is a real answer with words of its own: it is shown as the server wrote it.
  if (r.code === 'registry.quota_unavailable' || r.code === 'registry.quota_exceeded') return false;
  return (r.status === undefined && r.code === '') || r.status === 502 || r.status === 503 || r.status === 504;
}

/** One refused fact: the fact's own name (the server's `facts.` prefix dropped) and the server's own sentence (`details.errors`). */
export interface FieldRefusal { field: string; message: string }
export function fieldRefusals(err: unknown): FieldRefusal[] {
  const list = refusalOf(err).details.errors;
  if (!Array.isArray(list)) return [];
  return (list as Array<{ field?: string; message?: string }>)
    .filter((e) => e && typeof e.message === 'string' && e.message.trim())
    .map((e) => ({ field: String(e.field ?? '').replace(/^facts\./, '').replace(/\[\d+\].*$/, ''), message: String(e.message).trim() }));
}

/** The rows of a mixed batch refusal (`details.problems`). `facts` names the facts that need one pack size. */
export interface BatchProblem { gpid: string | null; code: string; field: string; message: string; facts?: string[] }
export function batchProblems(err: unknown): BatchProblem[] {
  const list = refusalOf(err).details.problems;
  return Array.isArray(list) ? (list as BatchProblem[]) : [];
}

/** The gate facts that differed (`details.fields`, names only). */
export function mismatchFields(err: unknown): string[] {
  const list = refusalOf(err).details.fields;
  return Array.isArray(list) ? list.map(String) : [];
}

/* ── the calls ───────────────────────────────────────────────────────────── */

// `form` is not sent: `remedy_key` with the maker and the pack names the group, and the form filter is case exact while the
// group key is not (packs whose form differs only in case would fall out of their group).
const groupParams = (storeId: string, g: GroupKey) => ({
  store_id: storeId,
  ...(g.brand_id ? { brand_id: g.brand_id } : {}),
  remedy_key: g.remedy_key,
  ...(g.pack_quantity ? { pack_quantity: g.pack_quantity } : {}),
  ...(g.pack_unit ? { pack_unit: g.pack_unit } : {}),
});

export const productFactsApi = {
  groups: (storeId: string, p: { limit?: number; skip?: number; brand_id?: string; form?: string; facts?: GroupsFactsFilter } = {}) =>
    call<FactGroups>('GET', `${COMMERCE}/fact-groups`, { params: { store_id: storeId, ...p } }),
  /** A group's packs; the proposal takes neither `limit` nor `cursor` (the server refuses a paging field a read does not use). */
  packs: (storeId: string, g: GroupKey, p: { limit?: number; cursor?: string } = {}) =>
    call<FactPacks>('GET', `${COMMERCE}/fact-groups/packs`, { params: { ...groupParams(storeId, g), ...p } }),
  proposal: (storeId: string, g: GroupKey) =>
    call<FactProposal>('GET', `${COMMERCE}/fact-groups/proposal`, { params: groupParams(storeId, g) }),
  accept: (storeId: string, items: AcceptItem[]) =>
    call<AcceptResult>('POST', `${COMMERCE}/projection/accept`, { data: { store_id: storeId, items } }),

  keyBatch: (b: { gpids: string[]; facts: FactsBody; pharmacist: { name: string; registration: string }; note?: string }) =>
    call<FactBatch>('POST', REGISTRY, { data: b }),
  batches: (status = 'awaiting_second_key') => call<{ items: FactBatch[] }>('GET', REGISTRY, { params: { status } }),
  batch: (id: string) => call<FactBatch>('GET', `${REGISTRY}/${encodeURIComponent(id)}`),
  confirm: (id: string, bodySha256: string, second: SecondKey) =>
    call<{ batch_id: string; published: unknown[] }>('POST', `${REGISTRY}/${encodeURIComponent(id)}/confirm`, { data: { body_sha256: bodySha256, ...second } }),
  discard: (id: string, reason: string) =>
    call<{ id: string; done: string }>('POST', `${REGISTRY}/${encodeURIComponent(id)}/discard`, { data: { reason } }),
};
