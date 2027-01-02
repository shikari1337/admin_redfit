// Run: node --test src/lib/orderAddress.test.ts (made up addresses, no real person)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressForm, editedAddress, orderPhone, orderStreet, orderTown } from './orderAddress.ts';

test('a website order gives its own street and district', () => {
  const a = { fullName: 'Test Buyer', address: '12 Sample Road', addressLine1: '12 Sample Road, old', district: 'Sampleganj', city: 'Sample City' };
  assert.equal(orderStreet(a), '12 Sample Road');
  assert.equal(orderTown(a), 'Sampleganj');
});

test('a marketplace order gives its first line and its city', () => {
  const a = { fullName: 'Test Buyer', addressLine1: '7 Example Lane', city: 'Exampleton', state: 'Delhi', pincode: '110001' };
  assert.equal(orderStreet(a), '7 Example Lane');
  assert.equal(orderTown(a), 'Exampleton');
});

test('the snake case line is read, a blank is skipped, and nothing held gives an empty text', () => {
  assert.equal(orderStreet({ address: '  ', address_line1: '3 Trial Street' }), '3 Trial Street');
  assert.equal(orderTown({ district: '', city: 'Trialpur' }), 'Trialpur');
  assert.equal(orderStreet({}), '');
  assert.equal(orderTown(null), '');
});

const KEYS = ['fullName', 'mobileNumber', 'email', 'address', 'addressLine2', 'landmark', 'district', 'state', 'pincode', 'region'];
const website = { fullName: 'Test Buyer', mobileNumber: '9000000000', address: '12 Sample Road', addressLine1: '12 Sample Road',
  district: 'Sampleganj', city: 'Sample City', state: 'Delhi', pincode: '110001', latitude: 1.5 };
const marketplace = { fullName: 'Test Buyer', addressLine1: '7 Example Lane', city: 'Exampleton', state: 'Delhi', pincode: '110001' };

test('an edited website address keeps both keys of a changed pair alike, and leaves the rest', () => {
  const form = addressForm(website, KEYS);
  assert.deepEqual(editedAddress(website, form), website);
  assert.deepEqual(editedAddress(website, { ...form, address: ' 14 Sample Road ' }),
    { ...website, address: '14 Sample Road', addressLine1: '14 Sample Road' });
  assert.deepEqual(editedAddress(website, { ...form, district: 'Newganj' }), { ...website, district: 'Newganj', city: 'Newganj' });
  assert.deepEqual(editedAddress(website, { ...form, landmark: 'Near the park' }), { ...website, landmark: 'Near the park' });
});

test('an edited marketplace address gains no key it did not hold unless that field was changed', () => {
  const form = addressForm(marketplace, KEYS);
  assert.equal(orderPhone(marketplace), '');
  assert.equal(form.address, '7 Example Lane');
  assert.equal(form.district, 'Exampleton');
  assert.deepEqual(editedAddress(marketplace, form), marketplace);
  assert.deepEqual(editedAddress(marketplace, { ...form, pincode: '110002' }), { ...marketplace, pincode: '110002' });
  assert.deepEqual(editedAddress(marketplace, { ...form, address: '9 Example Lane', district: 'Newton' }),
    { ...marketplace, address: '9 Example Lane', addressLine1: '9 Example Lane', district: 'Newton', city: 'Newton' });
});
