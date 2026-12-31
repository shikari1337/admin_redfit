import { listMeta, v2call } from './http';
import { minorOf } from './pricing';

/**
 * App prices (lane APP-PRICE-1): a price rule limited to the store's app, `price_rules.channels =
 * ["storefront_app"]`, on the existing resource `/api/v2/commerce/pricing/rules` (products.read,
 * products.manage; deleting needs products.delete). The app's checkout and the prices the app shows run
 * the same rule (growcord-rs apps/commerce/docs/PRICING.md, "App only prices"); the website never meets it.
 *
 * Only the retail price is changed (`track` retail). A rule stops the ones after it, so the most exact
 * one must come first: a pack, then a product, a category, the whole store (`PRIORITY`). Of two on the
 * same target the server takes the older, so a second one is refused here (`clashOf`).
 */
const RULES = '/api/v2/commerce/pricing/rules';
const APP_CHANNEL = 'storefront_app';
/** The booking currency every rule amount is kept in (`stage::BOOKING`). */
export const APP_PRICE_CURRENCY = 'INR';

export type AppPriceScope = 'pack' | 'product' | 'category' | 'store';
const PRIORITY: Record<AppPriceScope, number> = { pack: 10, product: 20, category: 30, store: 40 };
export const SCOPE_WORDS: Record<AppPriceScope, string> = {
  pack: 'One pack', product: 'Every pack of a product', category: 'Categories', store: 'Every product',
};

export interface AppPriceRule {
  id: string;
  name: string;
  is_active: boolean;
  priority: number;
  track: string;
  channels: string[];
  product_ids: string[];
  variation_ids: string[];
  category_ids: string[];
  action_kind: string | null;
  action_amount: unknown;
  action_percent: string | number | null;
  starts_at: string | null;
  ends_at: string | null;
}

export interface AppPriceDraft {
  scope: AppPriceScope;
  /** What the rule names, as people read it. */
  label: string;
  productId: string | null;
  variationId: string | null;
  /** Every category the rule covers, the ones under a picked category included. */
  categoryIds: string[];
  kind: 'fixed_price' | 'percent_off_current';
  /** Minor units. */
  amount: number | null;
  /** Milli-percent (5250 is 5.25%). */
  percent: number | null;
  startsAt: string | null;
  endsAt: string | null;
}

export const isAppPrice = (r: Pick<AppPriceRule, 'channels'>): boolean =>
  Array.isArray(r.channels) && r.channels.length === 1 && r.channels[0] === APP_CHANNEL;

export function scopeOf(r: AppPriceRule): AppPriceScope {
  if (r.variation_ids?.length) return 'pack';
  // A product without packs is priced as one pack: its priority says so.
  if (r.product_ids?.length) return r.priority === PRIORITY.pack ? 'pack' : 'product';
  return r.category_ids?.length ? 'category' : 'store';
}

/** What stops the draft from being saved, in plain words; null when it can be. */
export function draftProblem(d: AppPriceDraft): string | null {
  if (d.scope === 'pack' && !d.productId && !d.variationId) return 'Choose the pack.';
  if (d.scope === 'product' && !d.productId) return 'Choose the product.';
  if (d.scope === 'category' && d.categoryIds.length === 0) return 'Choose a category.';
  if (d.kind === 'fixed_price') {
    if (d.scope !== 'pack') return 'A set price is for one pack. Use a percent here.';
    if (!d.amount || d.amount <= 0) return 'Enter the app price.';
  } else if (!d.percent || d.percent <= 0 || d.percent >= 100000) return 'Enter a percent above 0 and below 100.';
  if (d.startsAt && d.endsAt && Date.parse(d.startsAt) >= Date.parse(d.endsAt)) return 'The end must be after the start.';
  return null;
}

/** The price and dates of a draft: what an edit may change. */
export function valueBody(d: AppPriceDraft): Record<string, unknown> {
  const fixed = d.kind === 'fixed_price';
  return {
    action_kind: d.kind,
    action_amount: fixed ? { minor: d.amount, currency: APP_PRICE_CURRENCY } : null,
    // Always stated: a rule saved as a percent holds none, and the server refuses an amount without it.
    currency: APP_PRICE_CURRENCY,
    action_percent: fixed ? null : String((d.percent ?? 0) / 1000),
    starts_at: d.startsAt,
    ends_at: d.endsAt,
  };
}

/** A new rule; always saved off, a person turns it on in the list. */
export function createBody(d: AppPriceDraft): Record<string, unknown> {
  return {
    ...valueBody(d),
    name: `App price: ${d.label}`.slice(0, 160),
    is_active: false,
    priority: PRIORITY[d.scope],
    on_match: 'stop',
    track: 'retail',
    channels: [APP_CHANNEL],
    variation_ids: d.scope === 'pack' && d.variationId ? [d.variationId] : [],
    // A product without packs is named by itself.
    product_ids: d.productId && (d.scope === 'product' || (d.scope === 'pack' && !d.variationId)) ? [d.productId] : [],
    category_ids: d.scope === 'category' ? d.categoryIds : [],
  };
}

const same = (a: string[], b: unknown) => Array.isArray(b) && a.length === b.length && a.every((x) => b.includes(x));

/** The rule that already prices exactly what the draft names. */
export function clashOf(rules: AppPriceRule[], d: AppPriceDraft): AppPriceRule | null {
  const b = createBody(d);
  return rules.find((r) => same(r.variation_ids ?? [], b.variation_ids) && same(r.product_ids ?? [], b.product_ids)
    && same(r.category_ids ?? [], b.category_ids)) ?? null;
}

/** A saved rule as a draft, to change its price or dates. */
export function draftOf(r: AppPriceRule): AppPriceDraft {
  const percent = r.action_percent === null || r.action_percent === undefined ? null : Math.round(Number(r.action_percent) * 1000);
  return {
    scope: scopeOf(r), label: r.name,
    productId: r.product_ids?.[0] ?? null, variationId: r.variation_ids?.[0] ?? null, categoryIds: r.category_ids ?? [],
    kind: r.action_kind === 'fixed_price' ? 'fixed_price' : 'percent_off_current',
    amount: minorOf(r.action_amount), percent: Number.isFinite(percent) ? percent : null,
    startsAt: r.starts_at, endsAt: r.ends_at,
  };
}

export type AppPriceState = 'inactive' | 'scheduled' | 'expired' | 'active';
export function stateOf(r: AppPriceRule, now: number): AppPriceState {
  if (!r.is_active) return 'inactive';
  if (r.starts_at && Date.parse(r.starts_at) > now) return 'scheduled';
  return r.ends_at && Date.parse(r.ends_at) < now ? 'expired' : 'active';
}

const PAGE = 200;

/** Running rules that also change the retail price outside the app: an app price replaces them in the
 *  app, or one that comes first and stops wins over it, so the two prices must be compared. */
export const generalRules = (rules: AppPriceRule[], now: number): AppPriceRule[] =>
  rules.filter((r) => !isAppPrice(r) && r.track !== 'wholesale' && stateOf(r, now) === 'active');

/** Every price rule of the store, by priority. */
export async function listRules(): Promise<AppPriceRule[]> {
  const out: AppPriceRule[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const got = await v2call<AppPriceRule[]>('GET', RULES, { params: { limit: PAGE, offset, sort: 'priority' }, keepMoney: true });
    const rows = Array.isArray(got) ? Array.from(got) : [];
    out.push(...rows);
    const total = Number(listMeta(got).total);
    if (rows.length < PAGE || offset + rows.length >= total) return out;
  }
}

export const createAppPrice = (d: AppPriceDraft) => v2call('POST', RULES, { data: createBody(d) });
export const changeAppPrice = (id: string, body: Record<string, unknown>) =>
  v2call('PATCH', `${RULES}/${encodeURIComponent(id)}`, { data: body });
export const deleteAppPrice = (id: string) => v2call('DELETE', `${RULES}/${encodeURIComponent(id)}`);
