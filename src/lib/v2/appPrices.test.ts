/**
 * Tests for lib/v2/appPrices.ts (lane APP-PRICE-1): what an app price saves and when it runs. The admin has no test runner:
 *   npx esbuild src/lib/v2/appPrices.test.ts --bundle --platform=node --alias:@=./src --define:import.meta.env={} \
 *     --banner:js='globalThis.window={addEventListener(){},location:{origin:"",pathname:""}};globalThis.localStorage={getItem(){return null},setItem(){},removeItem(){}};' --outfile=<scratch>/t.cjs && node <scratch>/t.cjs
 * It throws on the first failure. The app never imports it.
 */
import { clashOf, createBody, draftOf, draftProblem, generalRules, isAppPrice, scopeOf, stateOf, valueBody, type AppPriceDraft, type AppPriceRule } from './appPrices';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}
const base: AppPriceDraft = {
  scope: 'pack', label: 'Arnica 30, 300100', productId: 'p1', variationId: 'v1', categoryIds: [], kind: 'fixed_price', amount: 24900,
  percent: null, startsAt: null, endsAt: null,
};
const pack = createBody(base);
eq([pack.channels, pack.track, pack.is_active, pack.on_match, pack.priority], [['storefront_app'], 'retail', false, 'stop', 10], 'app only, retail only, saved off');
eq([pack.variation_ids, pack.product_ids, pack.action_amount, pack.action_percent], [['v1'], [], { minor: 24900, currency: 'INR' }, null], 'a pack');
eq(createBody({ ...base, variationId: null }).product_ids, ['p1'], 'a product without packs is named by itself');
const cat = createBody({ ...base, scope: 'category', productId: null, variationId: null, categoryIds: ['c1', 'c2'], kind: 'percent_off_current', percent: 5250 });
eq([cat.category_ids, cat.product_ids, cat.action_percent, cat.action_amount, cat.priority], [['c1', 'c2'], [], '5.25', null, 30], 'a category');

eq(draftProblem(base), null, 'a full draft');
eq(!!draftProblem({ ...base, amount: 0 }), true, 'no free pack');
eq(!!draftProblem({ ...base, scope: 'store' }), true, 'no one price for every product');
eq(!!draftProblem({ ...base, kind: 'percent_off_current', percent: 100000 }), true, 'never 100 percent off');
eq(!!draftProblem({ ...base, scope: 'category', kind: 'percent_off_current', percent: 5000 }), true, 'a category must be chosen, or every product would be priced');
eq(!!draftProblem({ ...base, startsAt: '2027-01-02T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' }), true, 'the end after the start');

const saved = { id: 'r1', ...pack, starts_at: null, ends_at: '2027-01-01T00:00:00Z' } as unknown as AppPriceRule;
eq([scopeOf(saved), draftOf(saved).amount], ['pack', 24900], 'read back');
eq(draftProblem(draftOf(saved)), null, 'a saved pack price can be changed');
const bare = { id: 'r2', ...createBody({ ...base, variationId: null }), starts_at: null, ends_at: null } as unknown as AppPriceRule;
eq([scopeOf(bare), draftProblem(draftOf(bare))], ['pack', null], 'and so can one of a product without packs');
const whole = { id: 'r3', ...createBody({ ...base, scope: 'product', kind: 'percent_off_current', percent: 5000 }), starts_at: null, ends_at: null } as unknown as AppPriceRule;
eq([scopeOf(whole), draftProblem(draftOf(whole))], ['product', null], 'every pack of a product stays that');
const general = (over: object) => ({ ...saved, id: 'g', channels: [], is_active: true, ...over }) as AppPriceRule;
eq(generalRules([general({}), general({ track: 'wholesale' }), general({ is_active: false }), saved], 0).length, 1, 'only running retail rules outside the app');
eq(valueBody(draftOf(saved)).action_amount, { minor: 24900, currency: 'INR' }, 'an edit keeps the amount');
eq([valueBody(base).currency, valueBody({ ...base, kind: 'percent_off_current', percent: 5000 }).currency], ['INR', 'INR'], 'the currency is always stated');
eq(clashOf([saved], base)?.id, 'r1', 'a second price for the same pack is found');
eq(clashOf([saved], { ...base, variationId: 'v2' }), null, 'another pack is free');
eq([isAppPrice(saved), isAppPrice({ channels: [] }), isAppPrice({ channels: ['storefront_app', 'pos'] })], [true, false, false], 'only rules of the app alone');
const on = { ...saved, is_active: true };
eq([stateOf(saved, 0), stateOf(on, Date.parse('2026-12-31')), stateOf(on, Date.parse('2027-01-01T00:00:01Z'))], ['inactive', 'active', 'expired'], 'states');
console.log(`appPrices: ${checks} checks passed`);
