/**
 * Cancelling a parcel, one way on every screen (the shipments board and the Growcord Ship overview).
 *
 * The backend's POST /shipments/:id/status {status: 'cancelled'} asks the courier to cancel first (Growcord Ship
 * always, and every carrier whose adapter can cancel, lane GS-FIX-5 B3; Growcord Ship also gives the shipping
 * charge back to the store's wallet). When the courier refuses, for example because the parcel is already picked
 * up, nothing changes and its own words are shown. Owner 29 Nov 2026: "add option to cancel shipment in growship".
 */
import { shipmentsAPI, errorText } from '../../services/api';
import { providerOf } from './shipmentFacts';

/**
 * Asks for a note, cancels, and tells the person what happened. Answers true when the parcel is cancelled, false
 * when the person stepped back or the courier refused (the caller reloads on true).
 */
export async function cancelShipmentAsked(shipment: any): Promise<boolean> {
  const id = String(shipment?._id ?? shipment?.id ?? '');
  if (!id) return false;
  const name = shipment?.shipmentNumber ?? shipment?.shipment_number ?? 'this shipment';
  const gs = providerOf(shipment) === 'growcord_ship';
  // GS-CANCEL-OPEN (owner 30 Nov 2026: "depends whether order was cancelled or just the shipment"): cancelling a
  // shipment never cancels its order. When every parcel of the order is cancelled, the backend puts the order back to
  // ship (board decide_order_status REOPEN, db rollup.reopen); only an order cancel, on the order page, cancels it.
  const notes = prompt(
    `Cancel ${name}. The courier is asked to cancel it first; if it refuses, nothing changes and you see why.`
    + (gs ? ' Growcord Ship gives the shipping charge back to your wallet.' : '')
    + ' The order is not cancelled: once every parcel of the order is cancelled, it goes back to the orders to ship.'
    + ' To cancel the order itself, use Cancel on the order page.'
    + ' A note for its history (optional):',
  );
  if (notes === null) return false;
  try {
    await shipmentsAPI.updateStatus(id, 'cancelled', notes.trim() || undefined);
    alert(`${name} is cancelled. Its order is not cancelled: once every parcel of the order is cancelled, it goes back to the orders to ship.`);
    return true;
  } catch (error: any) {
    // The server's words, the courier's refusal included (errorText reads either shape).
    alert(`Not cancelled: ${errorText(error, 'the courier did not cancel this shipment.')}`);
    return false;
  }
}
