/**
 * Dashboard, Overview tab: Sales by channel (DASH-2JAN, owner 2 Jan 2027: "channelwise stats, each channel in one view").
 *
 * One card per sales channel from the commerce panel's `channel_split` (insights `commerce_channel_split`: orders,
 * value and cancellations per `orders.sales_channel`, named by Commerce's one channel list). No extra request: the
 * Overview already asks for the commerce panel of this period and the period before. A channel's share is a bar in
 * one hue (a magnitude), so no colour stands for a channel and a filter never repaints one. A card opens the Orders
 * list on that channel and period.
 *
 * CHANNEL-MONEY-2JAN: each card also shows what came back, what was refunded, the estimated commission and fees and what
 * is left, and the table "All channels" puts the channels side by side with their total. All of it is in the same answer.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { KpiTile, TwinTable, Unavailable, type TileDelta } from '../panelAnalytics/Kit';
import { SERIES } from '../panelAnalytics/vizTheme';
import { fmtRupees } from '@/lib/money';
import { costsLink, partialWords, type ChannelCostFigures } from '@/lib/channelCosts';
import { useAuth } from '@/contexts/AuthContext';
import InfoTip from '../common/InfoTip';
import type { PanelRange } from './periods';
import { BlockTitle, fmtInt, fmtPct } from './shared';
import { trackOf } from './FunnelBars';

/** What came back and what is left, of the orders placed in the period. An older server answers none of these. */
export interface ChannelMoney {
  cancelled_value?: number;
  returned_orders?: number;
  returned_value?: number;
  refunded?: number;
  /** Estimated by the server from the channel's own settings; null while the channel has none. */
  costs?: ChannelCostFigures | null;
  net?: number;
}
export interface ChannelTotal extends ChannelMoney { orders: number; value: number; cancelled: number }

export interface ChannelRow extends ChannelMoney {
  /** The store's connection of this channel: null for one with none (website, app, counter), absent on an older server. */
  connection_id?: string | null;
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

const LEFT_TIP = 'Sales, less returned orders, less the estimated commission and fees. An order marked returned has no commission, no fee on each order and no percentage fee in the estimate, only the fees set on each returned order. Refunds are shown beside it and are not taken off. Commission and fees are estimates from the rates you set on each channel, not what the channel has billed.';
/** Commission and fees belong to a connection, so a channel without one has none to show. */
export const takesCosts = (r: ChannelRow) => !!r.costs || r.connection_id !== null;
const ordersWord = (n: number) => `${fmtInt(n)} ${n === 1 ? 'order' : 'orders'}`;

/**
 * Words with a link to the channel's own commission and expenses for a person who can set them, else the words alone.
 * The link sits above a tile's own link (KpiTile lays that over the whole tile).
 */
const SetLink: React.FC<{ row: ChannelRow; canSet: boolean; children: string }> = ({ row, canSet, children }) => {
  const to = canSet ? costsLink(row) : undefined;
  return to ? (
    <Link to={to} aria-label={`${row.label}: ${children}. Set commission and fees`}
      className="relative z-[1] font-medium text-info-ink underline underline-offset-2">{children}</Link>
  ) : <>{children}</>;
};

const MoneyLine: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <span className="flex flex-wrap justify-between gap-x-2">
    <span>{label}</span>
    <span className="tabular-nums text-gray-700">{children}</span>
  </span>
);

/** A card's own lines: returned, refunded, commission and fees, left. */
const CardMoney: React.FC<{ row: ChannelRow; canSet: boolean }> = ({ row, canSet }) => (
  <span className="mt-2 block space-y-0.5 border-t border-gray-100 pt-2">
    <MoneyLine label={Number(row.returned_orders) > 0 ? `Returned, ${ordersWord(Number(row.returned_orders))}` : 'Returned'}>
      {fmtRupees(row.returned_value)}
    </MoneyLine>
    <MoneyLine label="Refunded">{fmtRupees(row.refunded)}</MoneyLine>
    {takesCosts(row) && (
      <MoneyLine label="Commission and fees (estimate)">{row.costs ? fmtRupees(row.costs.total) : <SetLink row={row} canSet={canSet}>Not set</SetLink>}</MoneyLine>
    )}
    {partialWords(row.costs) && <span className="block"><SetLink row={row} canSet={canSet}>{partialWords(row.costs)}</SetLink></span>}
    <MoneyLine label={row.costs || !takesCosts(row) ? 'Left' : 'Left before commission and fees'}><strong>{fmtRupees(row.net)}</strong></MoneyLine>
  </span>
);

/** Every channel side by side, with the server's own total. */
const AllChannels: React.FC<{ rows: ChannelRow[]; total: ChannelTotal; canSet: boolean }> = ({ rows, total, canSet }) => {
  const takes = rows.filter(takesCosts).length;
  const set = rows.filter((r) => r.costs).length;
  // A cost cell: the estimate, "Not set" on a connected channel without rates, and nothing where there is no connection.
  const cost = (key: 'commission' | 'fees') => (_: unknown, r: ChannelRow | (ChannelTotal & { is_total: true })) => {
    if (r.costs) {
      const part = key === 'commission' ? partialWords(r.costs) : '';
      return (
        <>
          {fmtRupees(r.costs[key])}
          {part && (
            <span className="block text-xs font-normal text-gray-500">
              {'is_total' in r ? part : <SetLink row={r} canSet={canSet}>{part}</SetLink>}
            </span>
          )}
        </>
      );
    }
    if ('is_total' in r) return takes ? 'Not set' : '';
    return takesCosts(r) && <SetLink row={r} canSet={canSet && key === 'commission'}>Not set</SetLink>;
  };
  const withOrders = (v: number, n: number) => (
    <>{fmtRupees(v)}{Number(n) > 0 && <span className="block text-xs font-normal text-gray-500">{ordersWord(Number(n))}</span>}</>
  );
  return (
    <div className="space-y-2 pt-2" data-testid="all-channels">
      <BlockTitle aside={set < takes ? `Commission and fees are set for ${set} of ${takes} ${takes === 1 ? 'connected channel' : 'connected channels'}` : undefined}>
        <span className="inline-flex items-center gap-1.5">All channels <InfoTip text={LEFT_TIP} /></span>
      </BlockTitle>
      <TwinTable testId="all-channels-table" rows={rows} footer={{ ...total, label: 'All channels', is_total: true }}
        columns={[
          { key: 'label', label: 'Channel' },
          { key: 'orders', label: 'Orders', format: (v) => fmtInt(v) },
          { key: 'value', label: 'Sales', format: (v) => fmtRupees(v) },
          { key: 'cancelled_value', label: 'Cancelled', format: (v, r) => withOrders(v, r.cancelled) },
          { key: 'returned_value', label: 'Returned', format: (v, r) => withOrders(v, r.returned_orders) },
          { key: 'refunded', label: 'Refunded', format: (v) => fmtRupees(v) },
          { key: 'commission', label: 'Commission (estimate)', format: cost('commission') },
          { key: 'fees', label: 'Fees (estimate)', format: cost('fees') },
          { key: 'net', label: 'Left', format: (v) => fmtRupees(v) },
        ]} />
      {set < takes && (
        <p className="text-xs text-gray-500">Where commission and fees are not set, nothing is taken off for them in Left.</p>
      )}
    </div>
  );
};

export const ChannelSales: React.FC<{
  rows: ChannelRow[] | undefined;
  /** Every channel summed by the server; absent on an older one. */
  channelTotal?: ChannelTotal | null;
  previous: ChannelRow[] | null | undefined;
  range: PanelRange;
  vsLabel: string;
}> = ({ rows, channelTotal, previous, range, vsLabel }) => {
  const { hasPerm, canAccess } = useAuth();
  const canSet = hasPerm('channels.manage') && canAccess('channel_sync');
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
                    {channelTotal && <CardMoney row={r} canSet={canSet} />}
                  </>
                )} />
            );
          })}
        </div>
      )}
      {sorted.length > 0 && (channelTotal
        ? <AllChannels rows={sorted} total={channelTotal} canSet={canSet} />
        : <Unavailable>Returns, refunds, commission and fees by channel need the next server update.</Unavailable>)}
    </div>
  );
};
