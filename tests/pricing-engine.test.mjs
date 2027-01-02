import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceRules, selectedRules, targetFilter, policyUrl } from '../src/components/pricing/engineRules.ts';

const store = {scope:'store', id:null, margin_pct:'3'};
const brand = {scope:'brand', id:'b', max_discount_pct:'5'};
const variation = {scope:'variation', id:'v', shipping_minor:1250, tier_discounts:{dealer:'10'}};
const initial = [store, brand, variation];

test('a bulk brand change preserves unrelated policies and leaves the saved revision untouched', () => {
  const target = {scope:'brand', ids:['b','c'], names:['B','C']};
  const next = replaceRules(initial,target,{...brand,max_discount_pct:'0'});
  assert.deepEqual(next, [store,variation,{...brand,max_discount_pct:'0'},{...brand,id:'c',max_discount_pct:'0'}]);
  assert.equal(initial[1].max_discount_pct,'5');
  assert.deepEqual(targetFilter(target),{brand_ids:['b','c']});
  assert.equal(selectedRules(next,target).length,2);
});

test('store and SKU removals cannot erase other scopes', () => {
  const all = {scope:'store', ids:[],names:['Whole store']};
  const sku = {scope:'variation', ids:['v'],names:['V']};
  assert.deepEqual(replaceRules(initial,all,null), [brand,variation]);
  assert.deepEqual(replaceRules(initial,sku,null), [store,brand]);
  assert.deepEqual(targetFilter(sku),{ids:['v']});
  assert.deepEqual(targetFilter(all),{});
  assert.equal(policyUrl(sku),'/pricing/discovery?variation=v');
  assert.equal(policyUrl(all),'/pricing/discovery');
});

test('empty, oversized or duplicate selections cannot change scope', () => {
  const target = {scope:'variation',ids:[],names:[]};
  assert.throws(() => targetFilter(target), /Choose/);
  assert.throws(() => replaceRules(initial,target,variation), /500/);
  assert.throws(() => replaceRules(initial,{...target,ids:Array.from({length:501},(_,i)=>String(i))},variation), /500/);
  assert.equal(replaceRules(initial,{...target,ids:['v','v']},variation).length,3);
  assert.throws(() => replaceRules(Array(2000).fill(brand),{...target,ids:['v']},variation),/2,000/);
});

test('the buyer choice maps to retail, a business buyer with no tier, or a tier', async () => {
  const { buyerScenario, offMrp, BUSINESS } = await import('../src/components/pricing/engineRules.ts');
  assert.deepEqual(buyerScenario(''), {});
  assert.deepEqual(buyerScenario(undefined), {});
  assert.deepEqual(buyerScenario(BUSINESS), {business:true});
  assert.deepEqual(buyerScenario('gold'), {tier:'gold'});
  assert.equal(offMrp(10000, 9500), '5');
  assert.equal(offMrp(18000, 14900), '17.2');
  assert.equal(offMrp(0, 100), null);
  assert.equal(offMrp(10000, null), null);
});

test('a rule of one channel is set, replaced and removed without touching the others', () => {
  const app = {scope:'store', ids:[], names:['Whole store'], channel:'app'};
  const both = replaceRules(initial, app, {...store, margin_pct:'9'});
  assert.equal(both.length, 4);
  assert.deepEqual(both.at(-1), {...store, margin_pct:'9', channel:'app'});
  assert.deepEqual(selectedRules(both, {...app, channel:undefined}), [store]);
  assert.deepEqual(replaceRules(both, app, null), initial);
  assert.deepEqual(targetFilter(app), {channel:'app'});
});

test('a rule for every channel names none, and a category is previewed by its products', () => {
  const category = {scope:'category', ids:['c'], names:['C']};
  const [rule] = replaceRules([], category, {...store, channel:'app'});
  assert.equal('channel' in rule, false);
  assert.deepEqual([rule.scope, rule.id], ['category', 'c']);
  assert.deepEqual(targetFilter(category), {category_ids:['c']});
});
