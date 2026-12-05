/**
 * Tests for the bookings no courier took helpers of lib/v2/growship.ts (SHIP-FALLBACK-1). The admin has no test
 * runner, so this file runs on its own:
 *   npx esbuild src/lib/v2/growshipNotTaken.test.ts --bundle --platform=node --outfile=<scratch>/gsnt.test.js && node <scratch>/gsnt.test.js
 * It throws on the first failure and prints "growshipNotTaken: N checks passed" otherwise. The app never imports it.
 * The orders are 5 Dec 2026's (SM-14450 went to Homeomed's own Shiprocket on Ekart two seconds after Growcord Ship's
 * courier refused it); the AWBs are made up.
 */
import { bookedElsewhereOf, bookedElsewhereText, elsewhereStates, orderNumberOf, type GsConsignment } from './growship';

let checks = 0;
function eq(actual: unknown, expected: unknown, what: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
  checks += 1;
}

const gs = (ref: string): GsConsignment => ({ id: `c-${ref}`, shipper_reference: ref, status: 'pending_courier' });
const row = (order: string, provider: string, awb: string | null, status = 'pickup_scheduled', courier = 'Ekart Logistics Surface', source = 'store') => ({
  orders: [{ orderId: order }], shippingProvider: provider, status, courierName: courier,
  providerData: awb ? { awb, account_source: source } : {},
});

eq(orderNumberOf(gs('SM-14450')), 'SM-14450', 'the order number itself');
eq(orderNumberOf(gs('SM-14319-P2')), 'SM-14319', 'a second parcel');
eq(orderNumberOf(gs('SM-14319-R1')), 'SM-14319', 'a rebooking');
eq(orderNumberOf({ id: 'x' }), '', 'no reference');

const own = bookedElsewhereOf(gs('SM-14450'), [row('SM-14450', 'shiprocket', '7700000000001')]);
eq(own, { provider: 'shiprocket', accountSource: 'store', courier: 'Ekart Logistics Surface', awb: '7700000000001' }, 'booked on the own Shiprocket');
eq(bookedElsewhereText(own!), 'Booked on your own Shiprocket', 'its words');
eq(bookedElsewhereText({ provider: 'delhivery', accountSource: 'store', courier: null, awb: '1' }), 'Booked on another courier', 'another account');
// Review 1 N7: Growcord's platform Shiprocket, or a booking that did not record whose account, is never "your own".
const platform = bookedElsewhereOf(gs('SM-14450'), [row('SM-14450', 'shiprocket', '3', 'pickup_scheduled', 'Ekart', 'platform')]);
eq(bookedElsewhereText(platform!), 'Booked on Shiprocket', 'the platform Shiprocket');
eq(bookedElsewhereText({ provider: 'shiprocket', accountSource: null, courier: null, awb: '4' }), 'Booked on Shiprocket', 'whose account not recorded');

eq(bookedElsewhereOf(gs('SM-14450'), [row('SM-14450', 'growcord_ship', null)]), null, 'the refused Growcord Ship row itself');
eq(bookedElsewhereOf(gs('SM-14450'), [row('SM-14450', 'shiprocket', null)]), null, 'no waybill is no booking');
eq(bookedElsewhereOf(gs('SM-14450'), [row('SM-14450', 'shiprocket', '1', 'cancelled')]), null, 'a cancelled booking');
eq(bookedElsewhereOf(gs('SM-14450'), [row('SM-144501', 'shiprocket', '1')]), null, 'a search hit on another order');
eq(bookedElsewhereOf(gs('SM-14319-P2'), [row('SM-14319', 'shiprocket', '2')])?.awb, '2', 'a second parcel finds its order');

// Review 1 N8: a failed look-up, or a row with no order number, is "unknown", never "none" (book again).
const shown = [gs('SM-14450'), gs('SM-14399'), gs('SM-14431'), { id: 'c-none' }];
const found = new Map<string, any[] | null>([
  ['SM-14450', [row('SM-14450', 'shiprocket', '5')]],
  ['SM-14399', []],
  ['SM-14431', null],
]);
const states = elsewhereStates(shown, found);
eq(typeof states['c-SM-14450'] === 'object', true, 'booked elsewhere');
eq(states['c-SM-14399'], 'none', 'looked up, nothing found');
eq(states['c-SM-14431'], 'unknown', 'the look-up failed');
eq(states['c-none'], 'unknown', 'no order number to look up');

console.log(`growshipNotTaken: ${checks} checks passed`);
