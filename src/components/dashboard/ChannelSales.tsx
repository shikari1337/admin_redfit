/**
 * Dashboard, Overview tab: Sales by channel (DASH-2JAN, owner 2 Jan 2027: "channelwise stats, each channel in one view").
 *
 * One card per sales channel from the commerce panel's `channel_split` (insights `commerce_channel_split`: orders,
 * value and cancellations per `orders.sales_channel`, named by Commerce's one channel list). No extra request: the
 * Overview already asks for the commerce panel of this period and the period before. A channel's share is a bar in
 * one hue (a magnitude), so no colour stands for a channel and a filter never repaints one. A card opens the Orders
 * list on that channel and period.
 */
import React from 'react';
import { KpiTile, Unavailable, type TileDelta } from '../panelAnalytics/Kit';
import { SERIES } from '../panelAnalytics/vizTheme';
import { fmtRupees } from '@/lib/money';
import type { PanelRange } from './periods';
import { BlockTitle, fmtInt, fmtPct } from './shared';
import { trackOf } from './FunnelBars';

export interface ChannelRow {
  channel: string | null;
  label: string;
  orders: number;
  value: number;
  collected_orders: number;
  cancelled: number;
}

const keyOf = (r: ChannelRow) => r.channel ?? '';

/**
 * Orders list on one channel and the period, cancelled left out as the card counts them (Orders.tsx reads `channel`,
 * `from`, `to` and `exclude_cancelled`; a figure links with exactly its filters). The card also leaves replacement
 * orders out, which the list has no filter for.
 */
function ordersLink(code: string | null, range: PanelRange): string | undefined {
  if (!code) return undefined;
  const q = new URLSearchParams({ channel: code, exclude_cancelled: 'true' });
  if (range.from) q.set('from', range.from);
  if (range.to) q.set('to', range.to);
  return `/orders?${q.toString()}`;
}

const ShareBar: React.FC<{ pct: number; label: string }> = ({ pct, label }) => (
  <span className="mt-2 block" role="img" aria-label={`${label}: ${fmtPct(pct)} of sales`}>
    <span className="block h-1.5 w-full overflow-hidden rounded" style={{ background: trackOf(SERIES[0]) }}>
      <span className="block h-1.5 rounded" style={{ width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%`, background: SERIES[0] }} />
    </span>
  </span>
);

export const ChannelSales: React.FC<{
  rows: ChannelRow[] | undefined;
  previous: ChannelRow[] | null | undefined;
  range: PanelRange;
  vsLabel: string;
}> = ({ rows, previous, range, vsLabel }) => {
  // An older server answers no `channel_split`: say so once, never an empty grid that reads as no sales.
  if (rows === undefined) {
    return (
      <div className="space-y-2" data-testid="channel-sales">
        <BlockTitle>Sales by channel</BlockTitle>
        <Unavailable>The sales split by channel needs the next server update.</Unavailable>
      </div>
    );
  }
  const total = rows.reduce((s, r) => s + Math.max(0, Number(r.value) || 0), 0);
  const before = new Map((previous ?? []).map((r) => [keyOf(r), r]));
  const sorted = [...rows].sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));

  return (
    <div className="space-y-2" data-testid="channel-sales">
      <BlockTitle aside="Cancellations left out of sales and orders">Sales by channel</BlockTitle>
      {sorted.length === 0 ? (
        <Unavailable>No orders in this period.</Unavailable>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {sorted.map((r) => {
            const orders = Number(r.orders) || 0;
            const value = Number(r.value) || 0;
            const share = total > 0 ? (value / total) * 100 : 0;
            const was = previous ? before.get(keyOf(r)) : undefined;
            const delta: TileDelta | null = previous
              ? { current: value, previous: Number(was?.value ?? 0), label: vsLabel, goodWhen: 'up' }
              : null;
            return (
              <KpiTile key={keyOf(r) || 'none'} testId={`channel-${keyOf(r) || 'none'}`}
                label={r.label} value={fmtRupees(value)} delta={delta}
                to={ordersLink(r.channel, range)} linkLabel={`${r.label}: open its orders`}
                sub={(
                  <>
                    <span className="block">
                      {fmtInt(orders)} {orders === 1 ? 'order' : 'orders'}
                      {orders > 0 ? `, average ${fmtRupees(value / orders)}` : ''}
                    </span>
                    <span className="block">
                      {fmtPct(share)} of sales
                      {Number(r.cancelled) > 0 ? `, ${fmtInt(r.cancelled)} cancelled` : ''}
                    </span>
                    <ShareBar pct={share} label={r.label} />
                  </>
                )} />
            );
          })}
        </div>
      )}
    </div>
  );
};
