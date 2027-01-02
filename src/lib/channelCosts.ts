/**
 * Commission and expenses of one channel connection (CHANNEL-MONEY-2JAN B): the shapes of
 * `/api/v2/commerce/channels/{id}/costs`, the rows a person edits and the body a save sends. The server owns the rules
 * and refuses on Save; the hints here only say the same earlier.
 */
import { minorDigits, minorToMajor, toMoney, type Money } from './v2/money';

export type CostScope = 'all' | 'category' | 'brand' | 'product';
export type FeeKind = 'per_order' | 'percent_of_sale' | 'per_returned_order';
export interface CommissionRate { scope: CostScope; ref: string | null; percent: string; from: string; label?: string }
export interface ChannelFee { name: string; kind: FeeKind; amount: Money | null; percent: string | null; from: string }
export interface ChannelCosts { charged_on: string | null; commission: CommissionRate[]; fees: ChannelFee[] }
export interface ChannelCostsView {
  costs?: ChannelCosts | null; set?: boolean; limits?: { commission?: number; fees?: number };
  /** The code every amount must be in, the server's own choice; absent on an older one. */
  currency?: string | null;
}

/** The currency of a new amount: the costs answer's own, and the store settings' only where the answer has none. */
export const costsCurrency = (view: ChannelCostsView | null, fromSettings: string): string => view?.currency || fromSettings;

export const CHARGED_ON = [
  { value: 'price_with_tax', words: 'The price with tax' },
  { value: 'price_before_tax', words: 'The price before tax' },
];
export const SCOPES: Array<{ value: CostScope; words: string }> = [
  { value: 'all', words: 'Every product' }, { value: 'category', words: 'One category' },
  { value: 'brand', words: 'One brand' }, { value: 'product', words: 'One product' },
];
export const FEE_KINDS: Array<{ value: FeeKind; words: string }> = [
  { value: 'per_order', words: 'Amount on each order' },
  { value: 'percent_of_sale', words: 'Percent of the sale' },
  { value: 'per_returned_order', words: 'Amount on each returned order' },
];

/** A row being edited. `saved` rows are shown as they are: a change is a new row with its own date. */
export interface RateDraft { id: number; saved: boolean; scope: CostScope; ref: string; label: string; percent: string; from: string }
export interface FeeDraft { id: number; saved: boolean; name: string; kind: FeeKind; amount: string; currency: string; percent: string; from: string }
export interface CostsDraft { charged_on: string; commission: RateDraft[]; fees: FeeDraft[] }

export function costsDraft(view: ChannelCostsView, nextId: () => number): CostsDraft {
  const c = view.costs;
  return {
    // Nothing set means nothing chosen: a value beside `set: false` is a server's default, never the store's word.
    charged_on: view.set === false ? '' : c?.charged_on ?? '',
    commission: (c?.commission ?? []).map((r) => ({
      id: nextId(), saved: true, scope: r.scope, ref: r.ref ?? '', label: r.label ?? '', percent: String(r.percent ?? ''), from: r.from,
    })),
    fees: (c?.fees ?? []).map((f) => ({
      id: nextId(), saved: true, name: f.name, kind: f.kind, percent: f.percent === null || f.percent === undefined ? '' : String(f.percent),
      amount: f.amount ? String(minorToMajor(f.amount.minor, f.amount.currency)) : '', currency: f.amount?.currency ?? '', from: f.from,
    })),
  };
}

export const newRate = (id: number, from: string, like?: RateDraft): RateDraft => ({
  id, saved: false, scope: like?.scope ?? 'all', ref: like?.ref ?? '', label: like?.label ?? '', percent: '', from,
});
/** `currency` is the store's own, '' while it is not read yet. */
export const newFee = (id: number, from: string, currency: string, like?: FeeDraft): FeeDraft => ({
  id, saved: false, name: like?.name ?? '', kind: like?.kind ?? 'per_order', amount: '', currency, percent: '', from,
});

const percentFits = (t: string) => /^\d{1,3}(\.\d{1,2})?$/.test(t.trim()) && Number(t) <= 100;
const dayFits = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t);
const amountFits = (t: string, currency: string) => {
  const m = /^\d+(?:\.(\d+))?$/.exec(t.trim());
  return !!m && (m[1]?.length ?? 0) <= minorDigits(currency);
};
const PERCENT_HINT = 'Enter a percent from 0 to 100, with at most 2 decimals.';

export function rateHints(row: RateDraft, rows: RateDraft[]): string[] {
  const out: string[] = [];
  if (row.scope !== 'all' && !row.ref) out.push(`Choose the ${row.scope}.`);
  if (!percentFits(row.percent)) out.push(PERCENT_HINT);
  if (!dayFits(row.from)) out.push('Enter the day it starts.');
  else if (rows.some((r) => r.id !== row.id && r.scope === row.scope && r.ref === row.ref && r.from === row.from)) {
    out.push('There is already a rate for this from the same day.');
  }
  return out;
}

export function feeHints(row: FeeDraft, rows: FeeDraft[]): string[] {
  const out: string[] = [];
  const name = row.name.trim();
  if (!name) out.push('Enter a name.');
  if (name.length > 60) out.push('Keep the name to 60 characters.');
  if (row.kind === 'percent_of_sale' ? !percentFits(row.percent) : !amountFits(row.amount, row.currency)) {
    out.push(row.kind === 'percent_of_sale' ? PERCENT_HINT : 'Enter an amount of zero or more.');
  }
  if (row.kind !== 'percent_of_sale' && !row.currency) out.push("The store's currency could not be read. Close this window and open it again.");
  if (!dayFits(row.from)) out.push('Enter the day it starts.');
  else if (name && rows.some((r) => r.id !== row.id && r.name.trim().toLowerCase() === name.toLowerCase() && r.from === row.from)) {
    out.push('There is already a fee of this name from the same day.');
  }
  return out;
}

/** What still stops a save, in words; empty when it can be sent. Saved rows are the server's own and are not judged. */
export function costsBlocker(d: CostsDraft): string {
  if (!d.commission.length && !d.fees.length) return 'Add a commission rate or a fee before saving.';
  if (!d.charged_on) return 'Choose what a percentage is taken on.';
  const open = d.commission.some((r) => !r.saved && rateHints(r, d.commission).length) || d.fees.some((f) => !f.saved && feeHints(f, d.fees).length);
  return open ? 'Some rows need a change before saving.' : '';
}

/** The body's `costs`, exactly the contract's keys; each fee carries an amount or a percent, by its kind. */
export function costsBody(d: CostsDraft): ChannelCosts {
  return {
    charged_on: d.charged_on,
    commission: d.commission.map((r) => ({
      scope: r.scope, ref: r.scope === 'all' ? null : r.ref, percent: r.percent.trim(), from: r.from,
    })),
    fees: d.fees.map((f) => {
      const byPercent = f.kind === 'percent_of_sale';
      return {
        name: f.name.trim(), kind: f.kind, amount: byPercent ? null : toMoney(f.amount, f.currency),
        percent: byPercent ? f.percent.trim() : null, from: f.from,
      };
    }),
  };
}

/** The dashboard's estimate for one channel, or for all of them, from the rates above (insights `costs`). */
export interface ChannelCostFigures {
  commission: number; fees: number; total: number;
  /** Some of the sales belong to an account with no rates set; absent on an older server. */
  partial?: boolean;
}

/** Said beside an estimate that leaves some accounts out; '' for a whole one. */
export const partialWords = (costs: ChannelCostFigures | null | undefined): string =>
  (costs?.partial === true ? 'Covers only the accounts with rates set' : '');

/**
 * Where a channel's rates are set: its connection. A part estimate means several accounts of one code, and the one
 * named may already have its rates, so that link goes by the code and the Channels page lets the person choose.
 */
export function costsLink(row: { channel: string | null; connection_id?: string | null; costs?: ChannelCostFigures | null }): string | undefined {
  const to = row.costs?.partial ? row.channel || row.connection_id : row.connection_id || row.channel;
  return to ? `/channels?costs=${encodeURIComponent(to)}` : undefined;
}
