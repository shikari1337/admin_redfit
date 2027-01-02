/**
 * Dashboard, Overview tab: Shipping (moved out of OverviewTab and made fuller for DASH-2JAN, owner 2 Jan 2027:
 * "shipping funnel"). One read, the shipping panel the Overview already asked for below the fold
 * (GET /api/v2/insights/panels/shipping): the parcels booked in the period, how far they got, where each is now, the
 * delivered and RTO rates over decided orders, and the courier cost.
 */
import React from 'react';
import { ChartCard, KpiTile } from '../panelAnalytics/Kit';
import { SERIES } from '../panelAnalytics/vizTheme';
import InfoTip from '@/components/common/InfoTip';
import { fmtRupees } from '@/lib/money';
import { FunnelBars, trackOf } from './FunnelBars';
import { BlockTitle, fmtInt, fmtPct } from './shared';

const FUNNEL_SHIPPING: Array<[string, string]> = [
  ['shipped', 'Booked'], ['left_warehouse', 'Left the warehouse'], ['delivered', 'Delivered'],
];

/** Where the parcels booked in the period are now (the panel's `status_counts`, Ship's board words). */
const NOW: Array<{ key: string; label: string; keys: string[] }> = [
  { key: 'waiting', label: 'Waiting for pickup', keys: ['ready_to_pick', 'pickup_scheduled'] },
  { key: 'in_transit', label: 'On the way', keys: ['in_transit'] },
  { key: 'ndr', label: 'Failed delivery attempt', keys: ['ndr_failed_delivery'] },
  { key: 'delivered', label: 'Delivered', keys: ['delivered'] },
  { key: 'rto_in_transit', label: 'Coming back (RTO)', keys: ['rto_in_transit'] },
  { key: 'rto_delivered', label: 'Back with you (RTO)', keys: ['rto_delivered'] },
  { key: 'rto_failed', label: 'Return failed', keys: ['rto_failed'] },
];

/** What the shipping panel's two courier cost tiles count (GET /api/v2/insights/panels/shipping). */
const FORWARD_COST_TIP = 'What the parcels created in this period cost to send: the charge Growcord Ship billed (a return it charged is in RTO cost), otherwise the courier quote saved when each was booked, or the amount entered for a manual parcel. Cancelled parcels and return pickups are left out.';
const RTO_COST_TIP = 'For each parcel on its way back or back with you, in this order: what Growcord Ship charged for its return, else the return charge quoted when it was booked, else its forward cost as an estimate.';
/** The failed delivery attempt share (review 1 N2): parcels, not orders. */
const NDR_TIP = 'Shipments created in this period that are waiting after a failed delivery attempt right now, out of every shipment created in the period. It counts parcels, not orders: an order can have several.';
/**
 * The delivered and RTO rates (ANALYTICS-RTO-1, owner 12 Dec 2026): the backend's own, over the orders placed in the
 * period whose outcome is decided (GET /panels/shipping `orders`, the Delivery and RTO page's classification).
 */
const DECIDED_TIP = 'Of the orders placed in this period that reached a final outcome: delivered, returned by the customer, returned to origin (RTO), or lost or damaged. Orders still on their way and cancelled orders are not in the rate; they are counted on their own.';

const NowList: React.FC<{ total: number; counts: Record<string, number> }> = ({ total, counts }) => {
  const rows = NOW.map((n) => ({ ...n, value: n.keys.reduce((s, k) => s + (Number(counts[k]) || 0), 0) }));
  return (
    <div className="mt-5 border-t border-gray-100 pt-4" data-testid="shipping-now">
      <div className="mb-2 text-xs font-medium text-gray-600">Where they are now</div>
      <ul className="space-y-1.5 text-sm">
        {rows.map((r) => {
          const pct = total > 0 ? (r.value / total) * 100 : 0;
          return (
            <li key={r.key} className="grid grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-3">
              <span className="truncate text-right text-gray-600">{r.label}</span>
              <span className="block h-2 rounded" style={{ background: trackOf(SERIES[0]) }}
                role="img" aria-label={`${r.label}: ${fmtInt(r.value)} of ${fmtInt(total)}`}>
                <span className="block h-2 rounded" style={{ width: `${r.value > 0 ? Math.max(1.5, pct) : 0}%`, background: SERIES[0] }} />
              </span>
              <span className="w-28 text-right">
                <span className="font-medium tabular-nums text-gray-900">{fmtInt(r.value)}</span>
                <span className="ml-1.5 text-xs tabular-nums text-gray-400">{total > 0 ? fmtPct(pct) : ''}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="pt-2 text-xs text-gray-400">The percentage is each group against every parcel booked in the period.</p>
    </div>
  );
};

export const ShippingBlock: React.FC<{ shipping: any }> = ({ shipping }) => {
  const sc = shipping?.status_counts ?? {};
  const total = Number(shipping?.total_shipments ?? 0);
  const waiting = (Number(sc.ready_to_pick) || 0) + (Number(sc.pickup_scheduled) || 0);
  // Shipping is not a strict funnel (it branches into delivered, failed attempts and RTO):
  // "left the warehouse" is every parcel past pickup, whatever happened to it after.
  const values = { shipped: total, left_warehouse: Math.max(0, total - waiting), delivered: Number(sc.delivered) || 0 };
  const decided = shipping?.orders;
  const decidedN = Number(decided?.resolved ?? 0);
  const unpriced = Number(shipping?.unpriced_shipments ?? 0);

  return (
    <div className="space-y-2" data-testid="shipping">
      <BlockTitle>Shipping</BlockTitle>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <ChartCard title="Deliveries" sub={`${fmtInt(total)} shipments created in this period`} testId="chart-shipping">
            <FunnelBars steps={FUNNEL_SHIPPING} values={values} />
            <NowList total={total} counts={sc} />
          </ChartCard>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <KpiTile label={<>Delivered <InfoTip text={DECIDED_TIP} /></>}
            value={decidedN > 0 ? fmtPct(shipping.delivery_rate) : 'None yet'}
            sub={`of ${fmtInt(decidedN)} decided orders`} />
          <KpiTile label={<>Failed delivery attempts <InfoTip text={NDR_TIP} /></>} value={fmtPct(shipping.ndr_rate)}
            sub={`${fmtInt(sc.ndr_failed_delivery)} of ${fmtInt(total)} shipments${shipping.ndr_rate > 5 ? ', above 5%, worth a look' : ''}`} />
          <KpiTile label={<>Returned to origin (RTO) <InfoTip text={DECIDED_TIP} /></>}
            value={decidedN > 0 ? fmtPct(shipping.rto_rate) : 'None yet'}
            sub={`${fmtInt(Number(decided?.rto ?? 0))} of ${fmtInt(decidedN)} decided orders${shipping.rto_rate > 5 ? ', above 5%, worth a look' : ''}`} />
          <KpiTile label="Not decided yet" value={fmtInt(Number(decided?.open ?? 0))}
            sub={`orders on their way or not shipped yet; ${fmtInt(Number(decided?.cancelled ?? 0))} cancelled`} />
          <KpiTile label={<>Forward cost <InfoTip text={FORWARD_COST_TIP} /></>}
            value={fmtRupees(Number(shipping.forward_cost ?? 0))}
            sub={unpriced > 0
              ? `${fmtInt(unpriced)} ${unpriced === 1 ? 'shipment has' : 'shipments have'} no charge saved`
              : 'To send the parcels'} />
          <KpiTile label={<>RTO cost <InfoTip text={RTO_COST_TIP} /></>}
            value={fmtRupees(Number(shipping.rto_cost ?? 0))}
            sub="Charged or estimated" />
        </div>
      </div>
    </div>
  );
};
