import type { EngineRule, PolicyScope, PriceScenario } from '@/lib/v2/pricing';

export type Target = { scope: PolicyScope; ids: string[]; names: string[] };
export const scopeName = { store: 'Store', brand: 'Brand', variation: 'SKU' };
export const targetName = ({ scope, names }: Target) =>
  names.length > 1 ? names.length + (scope === 'brand' ? ' brands' : ' SKUs') : names[0];

export function selectedRules(rules: EngineRule[], target: Target) {
  const ids = new Set(target.ids);
  return rules.filter(r => r.scope === target.scope && (r.id === null || ids.has(r.id)));
}

// Replace only the explicitly reviewed scopes. The revision protects changes made in another tab.
export function replaceRules(rules: EngineRule[], target: Target, draft: EngineRule | null) {
  const selected = new Set(selectedRules(rules, target));
  const remaining = rules.filter(rule => !selected.has(rule));
  if (!draft) return remaining;
  const ids = target.scope === 'store' ? [null] : [...new Set(target.ids)];
  if (!ids.length || ids.length > 500) throw Error('Choose between 1 and 500 entries.');
  if (remaining.length + ids.length > 2000) throw Error('This would exceed 2,000 rules. Group SKUs under a brand instead.');
  return remaining.concat(ids.map(id => ({ ...draft, scope: target.scope, id })));
}

export function targetFilter(target: Target): PriceScenario {
  if (target.scope === 'store') return {};
  if (!target.ids.length) throw Error('Choose a brand or SKU to preview.');
  return target.scope === 'brand' ? { brand_ids: target.ids } : { ids: target.ids };
}

export const policyUrl = ({ scope, ids }: Target) =>
  scope === 'store' ? '/pricing/discovery' : '/pricing/discovery?' + new URLSearchParams({ [scope]: ids[0] });
