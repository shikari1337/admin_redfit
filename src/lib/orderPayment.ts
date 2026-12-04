/**
 * When an order may be confirmed, as the Orders list and the order page both read it (B2B-SHIP-1, owner 4 Dec 2026).
 *
 * A prepaid order waits for its money before Confirm. An order on the buyer's approved credit does not: the server
 * says so per order (`on_approved_credit`, Books' one rule of credit, commerce views/order_desk.rs), so this file
 * holds no rule of its own, only the reading of that flag.
 */

/** The order is on the buyer's approved credit (the server's flag, either spelling). */
export function isOnApprovedCredit(order: any): boolean {
  return (order?.onApprovedCredit ?? order?.on_approved_credit) === true;
}

/** Confirm waits for payment: prepaid, not paid, and not on approved credit. */
export function confirmWaitsForPayment(order: any): boolean {
  return order?.paymentMethod === 'prepaid' && order?.paymentStatus !== 'completed' && !isOnApprovedCredit(order);
}
