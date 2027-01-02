import type { EngineRule, PriceScenario, RuleChannel, RuleScope } from '@/lib/v2/pricing';

/** What a rule is set for. No channel = every channel. */
export type Target = { scope: RuleScope; ids: string[]; names: string[]; channel?: RuleChannel };
export const scopeName = { store: 'Store', brand: 'Brand', category: 'Category', variation: 'SKU' };
export const channelName = { '': 'Every channel', online_store: 'Website only', app: 'App only' };
const plural = { store: '', brand: ' brands', category: ' categories', variation: ' SKUs' };
export const targetName = ({ scope, names }: Target) =>
  names.length > 1 ? names.length + plural[scope] : names[0];

export function selectedRules(rules: EngineRule[], target: Target) {
  const ids = new Set(target.ids);
  return rules.filter(r => r.scope === target.scope && (r.channel ?? undefined) === target.channel && (r.id === null || ids.has(r.id)));
}

// Replace only the explicitly reviewed scopes. The revision protects changes made in another tab.
export function replaceRules(rules: EngineRule[], target: Target, draft: EngineRule | null) {
  const selected = new Set(selectedRules(rules, target));
  const remaining = rules.filter(rule => !selected.has(rule));
  if (!draft) return remaining;
  const ids = target.scope === 'store' ? [null] : [...new Set(target.ids)];
  if (!ids.length || ids.length > 500) throw Error('Choose between 1 and 500 entries.');
  if (remaining.length + ids.length > 2000) throw Error('This would exceed 2,000 rules. Use a brand or category rule instead.');
  // A rule for every channel names none, as rules saved before channels did.
  const { channel: _own, ...terms } = draft;
  const where = target.channel ? { channel: target.channel } : {};
  return remaining.concat(ids.map(id => ({ ...terms, ...where, scope: target.scope, id })));
}

export function targetFilter(target: Target): PriceScenario {
  const where = target.channel ? { channel: target.channel } : {};
  if (target.scope === 'store') return where;
  if (!target.ids.length) throw Error('Choose a brand, category or SKU to preview.');
  if (target.scope === 'brand') return { ...where, brand_ids: target.ids };
  return target.scope === 'category' ? { ...where, category_ids: target.ids } : { ...where, ids: target.ids };
}

export const policyUrl = ({ scope, ids }: Target) =>
  scope === 'store' ? '/pricing/discovery' : '/pricing/discovery?' + new URLSearchParams({ [scope]: ids[0] });

/** The preview's "Buyer" choice for a business buyer with no tier (every business buyer of a store without tiers). */
export const BUSINESS = '__business';

/** The buyer a preview prices: '' retail, BUSINESS a business buyer with no tier, else a configured tier. */
export function buyerScenario(choice?: string): Pick<PriceScenario, 'tier' | 'business'> {
  if (!choice) return {};
  return choice === BUSINESS ? { business: true } : { tier: choice };
}

/** Percent off MRP with one decimal, or null when either is unknown. */
export function offMrp(mrp?: number | null, price?: number | null): string | null {
  if (!mrp || mrp <= 0 || price == null) return null;
  return String(Math.round(((mrp - price) * 1000) / mrp) / 10);
}
