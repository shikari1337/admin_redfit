/**
 * `PUT /settings` (the legacy flat "save these sections" call) on v2 — MSG-0 §5, lane ADMIN-MSG-1.
 *
 * v2 has no flat settings write (`PATCH /commerce/settings`, settings.ts:445, is not mounted). Every store
 * setting is a registry definition written with `PATCH /commerce/settings/registry/{key}`, body
 * `{ fieldPath: value }` with the definition's own dotted field paths (`svc/settings_center.rs` `write`:
 * validated against the definition, its own write permission checked, a path it does not declare refused,
 * a read only field refused, the patch merged into the stored value). So the call is answered by:
 *
 *   1. reading the registry once (`GET /commerce/settings/registry`) for each definition's fields and the
 *      value the store holds now;
 *   2. for every top-level section of the body that IS a definition, flattening it to dotted paths and sending
 *      only the paths the definition declares and lets the store write (a field of type json is sent whole, so
 *      an object inside it is not lost), and only values that were given (a masked secret the page left out
 *      stays as it is);
 *   3. naming every field it does not write whose value differs from what the store holds (SETTINGS-1, AUDIT F3):
 *      a path the definition does not declare, a read only field, or a whole section this server has no setting
 *      for. A value equal to what the store already holds is not a change (a flag the masked read adds back, such
 *      as `accessTokenSet`, or an older copy the page sends as it was loaded): nothing is lost when it is not
 *      written, so it is listed in `kept`, not reported to the person.
 *
 * Sections are written one after the other; there is no cross-key transaction, so a refusal names what was
 * already saved. When anything was not saved the call fails with `v2.settings_partly_saved` after writing the
 * rest; its message names each field in plain words, and `fields` carries the exact paths.
 */
import { v2call } from '../http';

const S = '/api/v2/commerce';

/** Why a field was not written. */
export type NotSavedReason = 'not_a_field' | 'read_only' | 'no_setting';

export interface NotSavedField {
  /** The section's key (`general`) and the dotted path inside it (`currency`). */
  key: string;
  path: string;
  reason: NotSavedReason;
}

export interface RegistrySaveResult {
  /** The titles of the settings written. */
  saved: string[];
  /** `key.path` of every field not written whose value differs from what the store holds. */
  notSaved: string[];
  /** `key.path` of fields not written because the store already holds that same value. */
  kept: string[];
}

const errorData = (error: unknown) =>
  (error as { response?: { data?: { code?: unknown; saved?: unknown } } })?.response?.data;

/**
 * True for a partly saved answer: every section was sent and written, only fields the server does not keep were
 * left out. The form may then be read again whole: what it shows is what the store holds.
 */
export function isPartlySaved(error: unknown): boolean {
  return errorData(error)?.code === 'v2.settings_partly_saved';
}

/**
 * True when a failed save still wrote something: a partly saved answer, or a refusal after earlier settings were
 * written. What the page shows as in force is then out of date. After a refusal the form keeps what was typed
 * (the refused section and the ones after it were never written); only the in force figures are read again.
 */
export function savedSomeBeforeError(error: unknown): boolean {
  const saved = errorData(error)?.saved;
  return isPartlySaved(error) || (Array.isArray(saved) && saved.length > 0);
}

function flatten(obj: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else if (obj !== undefined) {
    out[prefix] = obj;
  }
  return out;
}

const at = (obj: unknown, path: string): unknown => (!path
  ? obj
  : path.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), obj));

const blank = (v: unknown) => v === undefined || v === null || v === '';

/** The same value as the store would read it: blank equals blank, and "500" equals 500. */
function same(a: unknown, b: unknown): boolean {
  if (blank(a) && blank(b)) return true;
  if (a === b) return true;
  if (a !== null && b !== null && a !== undefined && b !== undefined && typeof a !== 'object' && typeof b !== 'object') {
    return String(a) === String(b);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A path in plain words: "codFeeBelow" reads "cod fee below", "importerAddress.city" reads "importer address city". */
const words = (path: string) => path
  .split('.')
  .map((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase())
  .join(' ')
  .trim();

interface Dropped extends NotSavedField { title: string; name: string }

/**
 * "Site name & tagline (currency, language); Meta Pixel (read only: Pixel added through the Meta connection);
 * b2b gateway discount mode (no such setting here)".
 */
function describe(dropped: Dropped[]): string {
  const bySection = new Map<string, Dropped[]>();
  for (const d of dropped) bySection.set(d.key, [...(bySection.get(d.key) ?? []), d]);
  const MAX = 6;
  return [...bySection.values()].map((list) => {
    const title = list[0].title;
    const part = (reason: NotSavedReason, lead: string) => {
      const hits = list.filter((d) => d.reason === reason);
      if (!hits.length) return '';
      const names = hits.map((d) => d.name).filter(Boolean);
      const shown = names.length > MAX ? [...names.slice(0, MAX), `${names.length - MAX} more`] : names;
      if (!lead) return shown.join(', ');
      return shown.length ? `${lead}: ${shown.join(', ')}` : lead;
    };
    const inner = [
      part('not_a_field', ''),
      part('read_only', 'read only'),
      part('no_setting', 'no such setting here'),
    ].filter(Boolean).join('; ');
    return `${title} (${inner})`;
  }).join('; ');
}

export async function saveSettingsThroughRegistry(body: unknown): Promise<RegistrySaveResult> {
  const sections = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const reg = await v2call<any>('GET', `${S}/settings/registry`);
  const defs: any[] = reg?.definitions ?? reg?.center?.definitions ?? [];
  const byKey = new Map<string, any>(defs.map((d) => [String(d?.key), d]));

  const saved: string[] = [];
  const dropped: Dropped[] = [];
  const kept: string[] = [];
  for (const [key, section] of Object.entries(sections)) {
    if (section === undefined) continue;
    const def = byKey.get(key);
    const leaves = flatten(section);
    if (!def) {
      // No setting by this name that this person may see (unknown here, its module off, or not theirs to read):
      // nothing of it is written, so every value in it is named.
      for (const p of Object.keys(leaves)) {
        dropped.push({ key, path: p, reason: 'no_setting', title: words(key), name: words(p) });
      }
      continue;
    }
    const title = String(def.title || key);
    const fields: any[] = Array.isArray(def.fields) ? def.fields : [];
    const pathOf = (f: any) => String(f?.path ?? '');
    const patch: Record<string, unknown> = {};
    const whole = fields.find((f) => pathOf(f) === '');
    if (whole) {
      // A definition whose whole value is one field.
      if (!whole.readonly) patch[''] = section;
      else if (same(section, def.value)) kept.push(key);
      else dropped.push({ key, path: '', reason: 'read_only', title, name: String(whole.label || title) });
    } else {
      for (const [p, v] of Object.entries(leaves)) {
        const exact = fields.find((f) => pathOf(f) === p);
        const json = exact ? undefined : fields.find((f) => f?.type === 'json' && p.startsWith(`${pathOf(f)}.`));
        const field = exact ?? json;
        if (field && !field.readonly) {
          const fp = pathOf(field);
          if (!(fp in patch)) patch[fp] = exact ? v : at(section, fp);
          continue;
        }
        if (same(v, at(def.value, p))) { kept.push(`${key}.${p}`); continue; }
        dropped.push(field
          ? { key, path: p, reason: 'read_only', title, name: String(field.label || words(pathOf(field))) }
          : { key, path: p, reason: 'not_a_field', title, name: words(p) });
      }
    }
    if (!Object.keys(patch).length) continue;
    try {
      await v2call('PATCH', `${S}/settings/registry/${encodeURIComponent(key)}`, { data: patch });
      saved.push(title);
    } catch (e: any) {
      const why = e?.response?.data?.message || e?.response?.data?.error?.message || e?.message || 'refused';
      const err = new Error(`${title} was not saved: ${why}${saved.length ? ` (already saved: ${saved.join(', ')})` : ''}`) as Error & { response?: unknown };
      err.response = e?.response ?? { status: 400, data: { success: false, message: err.message } };
      if (err.response && typeof err.response === 'object') {
        (err.response as any).data = { ...((err.response as any).data ?? {}), message: err.message, saved };
      }
      throw err;
    }
  }
  const notSaved = dropped.map((d) => (d.path ? `${d.key}.${d.path}` : d.key));
  if (dropped.length) {
    const msg = `Saved: ${saved.join(', ') || 'nothing'}. Not saved, the earlier value stays: ${describe(dropped)}.`;
    const fields: NotSavedField[] = dropped.map(({ key, path, reason }) => ({ key, path, reason }));
    const err = new Error(msg) as Error & { response?: unknown };
    err.response = {
      status: 422, statusText: 'Partly saved', headers: {},
      data: { success: false, code: 'v2.settings_partly_saved', message: msg, fields, saved, kept },
    };
    throw err;
  }
  return { saved, notSaved, kept };
}
