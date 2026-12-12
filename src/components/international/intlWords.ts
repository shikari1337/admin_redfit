/**
 * Plain words and small sums of the International screens (INTL-ADMIN-CHK-1). Dates go through the admin's one date
 * module (`utils/date.ts`); money through `useAmounts` (the amount's own currency, the digits from the backend's
 * currency registry). Nothing here lists a country, a currency or a rate.
 */
import { todayIso, toDate } from '@/utils/date';

/**
 * How long is left before the stored deadline the SERVER sent (`capture_by`), from `now`: "2 days 4 hours", "35
 * minutes". Whether a row has lapsed is the server's own flag (`lapsed`), never read from this clock.
 */
export function timeLeftText(deadline: string | null | undefined, now: number): { text: string; passed: boolean; soon: boolean } | null {
  const at = toDate(deadline);
  if (!at) return null;
  const ms = at.getTime() - now;
  if (ms <= 0) return { text: 'Time is up, reload the list', passed: true, soon: false };
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const text = days > 0 ? `${plural(days, 'day')} ${plural(hours, 'hour')}`
    : hours > 0 ? `${plural(hours, 'hour')} ${plural(mins, 'minute')}` : plural(mins, 'minute');
  return { text, passed: false, soon: ms < 12 * 3_600_000 };
}

/** Whole days from the store's today to a `YYYY-MM-DD` date (negative = already past); null when it is not a date. */
export function daysUntil(date: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ''));
  if (!m) return null;
  const [ty, tm, td] = todayIso().split('-').map(Number);
  const a = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((a - b) / 86_400_000);
}

/** A status word as people read it ("requires_action" becomes "Requires action"). */
export function statusWords(status: string | null | undefined): string {
  const s = String(status ?? '').replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Not given';
}

/* ── the signed risk papers (INTL-ADMIN-BASIS-1) ─────────────────────────── */

/** The three kinds of paper the server accepts, in plain words, with what each one covers. */
export const PRESET_WORDS: Record<string, { name: string; about: string }> = {
  export_open: { name: 'Sell abroad, open', about: 'The company accepts the risk of selling to buyers in these countries on its own responsibility.' },
  personal_import: { name: 'Buyer imports for own use', about: 'The buyer is the importer and brings the goods in for personal use.' },
  b2b_importer: { name: 'Business importer', about: 'The buyer is a business that holds its own import papers.' },
};
export const presetName = (p: string | null | undefined): string => PRESET_WORDS[String(p)]?.name ?? statusWords(p);

/** The platform's reading of a paper, in plain words, with the chip colour. */
export const RISK_STATE_WORDS: Record<string, { text: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  awaiting_confirmation: { text: 'Waiting for a second person to confirm', tone: 'amber' },
  active: { text: 'In force', tone: 'green' },
  past_review: { text: 'Review date has passed', tone: 'red' },
  not_yet_signed: { text: 'Signing date is still ahead', tone: 'amber' },
  withdrawn: { text: 'Withdrawn', tone: 'neutral' },
  superseded: { text: 'Replaced by a newer paper', tone: 'neutral' },
};
export const riskStateWords = (s: string | null | undefined) => RISK_STATE_WORDS[String(s)] ?? { text: statusWords(s), tone: 'neutral' as const };

/** What a history line says. */
export const RISK_EVENT_WORDS: Record<string, string> = {
  confirmed: 'Confirmed',
  renewed: 'Review date moved',
  withdrawn: 'Withdrawn',
  superseded: 'Replaced by a newer paper',
};

/** The first characters of a document's fingerprint, enough to compare by eye. */
export const shortFingerprint = (sha: string | null | undefined): string => (sha ? `${sha.slice(0, 10)}` : '');

/** The longest a review day may be from the signing day (new paper) or from today (renewal), the server's own cap. */
export const REVIEW_MAX_DAYS = 365;

/** Country codes typed or pasted (comma, space, semicolon or line separated): upper case, no duplicates, in order. */
export function parseCodes(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean)));
}

/* ── product facts (INTL-ADMIN-2 part 1): one place for the plain label of every fact ──────────────────────────── */

/** How a fact is typed: a yes or no, a decimal, a whole number, a word from a short list, or free text. */
export type FactKind = 'bool' | 'decimal' | 'int' | 'choice' | 'text' | 'country';
export interface FactMeta {
  label: string;
  kind: FactKind;
  /** The second person types it again (the ten gate facts of the second key). */
  gate?: boolean;
  /** The words the server accepts for a `choice`. */
  choices?: readonly string[];
  /** One line for the (i) tip. */
  tip?: string;
}

export const FACT_META: Record<string, FactMeta> = {
  liquid: { label: 'Is a liquid', kind: 'bool', gate: true },
  ethanol_pct_v_v: { label: 'Alcohol, per cent of volume', kind: 'decimal', gate: true, tip: 'From 0 to 100, as printed on the label.' },
  fill_volume_ml: { label: 'Content of the pack, ml', kind: 'decimal', gate: true },
  ndps_controlled: { label: 'Controlled under the NDPS Act', kind: 'bool', gate: true },
  cites_appendix: { label: 'CITES appendix', kind: 'choice', gate: true, choices: ['I', 'II', 'III', 'none'], tip: 'Choose none when the label names no CITES appendix.' },
  disease_named: { label: 'The pack name names a disease or condition', kind: 'bool', gate: true },
  expiry_printed: { label: 'Batch and expiry are printed on the pack', kind: 'bool', gate: true },
  total_shelf_life_months: { label: 'Shelf life, months', kind: 'int', gate: true },
  un_number: { label: 'UN number', kind: 'text', gate: true, tip: 'Only when the label shows one. UN and four digits; the digits alone are accepted.' },
  days_supply_per_unit: { label: 'Days of supply in one unit', kind: 'int', gate: true },
  hsn: { label: 'HSN code', kind: 'text', tip: '4, 6 or 8 digits.' },
  weight_g: { label: 'Weight, grams', kind: 'int' },
  country_of_manufacture: { label: 'Country of manufacture', kind: 'country' },
  dg_class: { label: 'Dangerous goods class', kind: 'text' },
  packing_group: { label: 'Dangerous goods packing group', kind: 'text' },
  eq_code: { label: 'Excepted quantity code', kind: 'text' },
  source_kingdom: { label: 'Source of the material', kind: 'text' },
  source_species_latin: { label: 'Source species, Latin name', kind: 'text' },
  human_origin: { label: 'Of human origin', kind: 'bool' },
  ruminant_tissue: { label: 'Holds ruminant tissue', kind: 'bool' },
  porcine: { label: 'Holds porcine material', kind: 'bool' },
  wpa_schedule: { label: 'Wildlife Protection Act schedule', kind: 'text' },
  route: { label: 'Route of administration', kind: 'text' },
  label_indication: { label: 'Indication printed on the label', kind: 'text' },
  pharmacopoeia_method: { label: 'Pharmacopoeia method', kind: 'text' },
  hs6: { label: 'HS code, 6 digits', kind: 'text' },
  tariff_codes: { label: 'Tariff codes by country', kind: 'text' },
  dims: { label: 'Measured size', kind: 'text' },
  dims_source: { label: 'Where weight and size came from', kind: 'text' },
  dims_confirmed: { label: 'Weight and size confirmed by a person', kind: 'bool' },
};
export const factLabel = (field: string): string => FACT_META[field]?.label ?? statusWords(field);

/** The gate facts in the order the second person is asked them (the contract's ten). */
export const GATE_FACTS = Object.keys(FACT_META).filter((k) => FACT_META[k].gate);
/** Facts a person may add when the label gives them, beside the seven the server lists as typed from the label. */
export const OPTIONAL_LABEL_FACTS: readonly string[] = ['un_number', 'days_supply_per_unit'];

/** Where a starting value came from. */
export const SOURCE_WORDS: Record<string, string> = {
  catalogue: 'From the catalogue',
  rule: 'From a rule',
  empty: 'Empty',
};

/** How a group's packs stand. */
export const PACK_FACTS_WORDS: Record<string, { text: string; tone: 'green' | 'amber' | 'neutral' }> = {
  none: { text: 'No facts yet', tone: 'neutral' },
  pending: { text: 'Waiting to be accepted', tone: 'amber' },
  accepted: { text: 'Accepted', tone: 'green' },
};

/** A fact's value as a person reads it (yes or no, a number, text). */
export function factValueText(v: unknown): string {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  if (v == null) return '';
  if (typeof v === 'object') {
    const d = v as { l_mm?: number; w_mm?: number; h_mm?: number };
    return d.l_mm != null ? `${d.l_mm} by ${d.w_mm} by ${d.h_mm} mm` : '';
  }
  return String(v);
}

/** A potency and a pack as a pack line shows them ("30 C", "30 MLT"). */
export const packWords = (q: string | null | undefined, u: string | null | undefined): string => [q, u].filter(Boolean).join(' ') || 'Pack not named';

/* ── Product ids (INTL-ADMIN-3): the ten checks of a group, in plain labels. The server's own rule text is shown beside each. ── */
export const ID_CHECK_WORDS: Record<string, { label: string; todo: string }> = {
  G0: { label: 'Every active pack of these makers is staged', todo: 'Stage the products that are missing, then check again.' },
  G1: { label: 'Every row names its maker', todo: 'Open the rows and name the maker on the rows that lack one.' },
  G2: { label: 'Remedy and form are keyed', todo: 'Open the rows and key the remedy and the form.' },
  G3: { label: 'Potency has its scale', todo: 'Open the rows that name a potency and key the scale, for example C or X. A bare number is not read as a scale.' },
  G4: { label: 'Pack size is a quantity and a unit', todo: 'Open the rows and key the pack quantity and its unit.' },
  G5: { label: 'No two rows are the same product', todo: 'Find the rows that repeat and exclude or correct one of each pair.' },
  G6: { label: 'Barcodes are valid and used once', todo: 'Correct or clear the barcodes that are wrong or shared.' },
  G7: { label: 'Every row has its tax code (HSN)', todo: 'Open the rows and key the HSN code.' },
  G8: { label: 'The sample is judged in full with no error', todo: 'Draw the sample and judge every row of it. One error fails this check; correct the rows and draw again.' },
  G9: { label: 'No unconfirmed dimensions', todo: 'Confirm the dimensions in the catalogue first.' },
};
export const idCheckLabel = (gate: string): string => ID_CHECK_WORDS[gate]?.label ?? 'Another check';

/** Potency scales the register knows, with plain words. */
export const POTENCY_SCALES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'X', label: 'X, decimal' },
  { value: 'C', label: 'C, centesimal' },
  { value: 'K', label: 'K, Korsakovian' },
  { value: 'LM', label: 'LM, fifty millesimal' },
  { value: 'MT', label: 'Mother tincture' },
];

/** A potency as a person reads it ("30 C"); empty when none is keyed. */
export const potencyText = (p: { scale: string; value: string } | null | undefined): string =>
  !p ? '' : p.scale === 'MT' ? 'Mother tincture' : p.scale === 'LM' ? `LM ${p.value}` : `${p.value} ${p.scale}`;

/* ── Product ids, round 2 (INTL-ADMIN-3): states from the server's own words, and what to do about each thing that blocks issuing ── */
export const ROW_STATE_WORDS: Record<string, { text: string; tone: 'green' | 'amber' | 'neutral' }> = {
  staged: { text: 'Staged', tone: 'neutral' },
  left_out: { text: 'Left out', tone: 'amber' },
  issued: { text: 'Has its product id', tone: 'green' },
  proposal: { text: 'Not staged yet', tone: 'neutral' },
};
export const ID_BLOCKING_WORDS: Record<string, string> = {
  no_passed_report: 'No signed report covers the rows as they are now. Sign the report in step 6.',
  no_dry_run: 'No trial run covers the rows as they are now. Run the trial run below.',
  live_run_on_other_keys: 'Issuing of this group was started on rows that have changed since, so it cannot go on as it is. Close this run below; then draw a new sample, sign a new report and do a new trial run.',
  live_run_on_other_keys_unserved: 'Issuing of this group was started on rows that have changed since, so it cannot go on as it is. Closing a run comes with the next update of the server; until then ask Growcord.',
};
/** Blockers that mean "not yet": one calm line, no button. */
export const ID_NOT_YET_CODES: readonly string[] = ['register_not_ready', 'switch_off'];
export const ID_NOT_YET_LINE = 'Issuing is not switched on in this deployment yet. Growcord switches this on after the product register is set up. Nothing is wrong and you can come back to this step.';
export const ID_NEXT_UPDATE_LINE = 'This part arrives with the next update of the server. Nothing is wrong and there is nothing to do yet.';
export const SAMPLE_STATUS_WORDS: Record<string, string> = {
  open: 'Open for judging', passed: 'Passed', failed: 'Failed with an error', superseded: 'Replaced by a newer sample',
};
export const RUN_STATE_WORDS: Record<string, string> = { minting: 'Part way', done: 'Finished', failed: 'Stopped on a problem' };

/* ── the Prices tab (INTL-ADMIN-4) ───────────────────────────────────────── */

/** A problem of a price sheet line in plain words, by the server's code (price_sheet.rs `PriceSheetProblem`); the line's own sentence is shown beside it. */
export const PRICE_PROBLEM_WORDS: Record<string, string> = {
  row_required: 'Line is missing a required value',
  unknown_sku: 'Pack code not found',
  unknown_store: 'Store not found',
  home_store: 'Line names the home store',
  bad_track: 'Track not understood',
  bad_mode: 'Mode not understood',
  bad_price: 'Price not understood',
  currency_mismatch: 'Currency differs from the store\'s',
  bad_multiplier: 'Multiplier not understood',
  bad_condition: 'Tier, buyer or quantity not understood, or given on a retail line',
  no_rate: 'No pricing rate is locked for the store\'s currency',
  no_export_base: 'The pack holds no base price this quarter',
  duplicate: 'The same line appears twice',
  store_follows_source: 'The store takes its prices from another store',
};
export const priceProblemWords = (code: string): string => PRICE_PROBLEM_WORDS[code] ?? statusWords(code);

/** Where a country store's prices come from, by the server's `state`. */
export const SOURCE_STATE_WORDS: Record<string, string> = { own: 'Its own prices', follows: 'Takes its prices from another store', follows_default: 'Takes its prices from its currency\'s default store' };

/**
 * Why a store and its price source sell nothing, by the server's `fault`, with what to do. A word this screen does not know
 * is shown with the same advice.
 */
export const SOURCE_FAULT_WORDS: Record<string, string> = {
  source_unknown: 'The store it takes prices from is not a country store of this organisation.',
  source_is_home: 'The home store cannot be a price source.',
  no_currency: 'The store names no selling currency.',
  currency_mismatch: 'The store it takes prices from sells in another currency.',
  source_follows: 'The store it takes prices from itself takes prices from another store.',
  source_unreadable: 'The store it takes prices from could not be read.',
  record_malformed: 'The saved price sources cannot be read.',
};
export const sourceFaultWords = (fault: string): string => SOURCE_FAULT_WORDS[fault] ?? `The price source has a fault (${statusWords(fault).toLowerCase()}).`;
export const SOURCE_FAULT_TODO = 'This store sells nothing until it is fixed: choose its own prices or another store of the same currency below, and save.';

/** "1 pack" / "12 packs". */
export const packsCount = (n: number): string => `${n} ${n === 1 ? 'pack' : 'packs'}`;

/* ── INTL-ADMIN-6: closing a stuck run ── */
export const CLOSE_RUN_WORDS = {
  title: 'Close this run',
  what: 'Closing ends the issue run of this group that was started on rows which have changed since. Product ids already issued stay. Nothing is issued by closing.',
  after: 'Afterwards draw a new sample and judge it, sign a new report and do a new trial run before issuing can start again.',
  done: 'The run is closed. Product ids already issued stay. Draw a new sample and judge it, sign a new report and do a new trial run before issuing again.',
};
