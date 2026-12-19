import test from 'node:test'
import assert from 'node:assert/strict'
import {singleStock, stockChange} from '../src/lib/singleInventory.ts'

test('an ERP update cannot be overwritten on an unrelated save', () => {
  const single = {product_type: 'single', stock: 6, variations: [{stock: 15}]}
  const loaded = singleStock(single)
  assert.equal(loaded, 15)
  single.variations[0].stock = 12
  assert.equal(stockChange('single', 15, loaded), undefined)
  assert.equal(stockChange('single', 0, loaded), 0)
})
test('zero is authoritative, even if a legacy parent still has stock', () => {
  assert.equal(singleStock({stock: 25, variations: [{stock: 0}]}), 0)
  assert.equal(singleStock({stock: 6, variations: []}), 6)
  assert.equal(singleStock({stock: 6, variations: [{stock: null}]}), undefined)
})
test('a pack product never submits a product quantity', () => {
  assert.equal(singleStock({productType: 'variation', variations: [{stock: 3}]}), undefined)
  assert.equal(singleStock({stock: 6, variations: [{stock: 3},{stock: 7}]}), undefined)
  assert.equal(stockChange('variation', 5), undefined)
})
