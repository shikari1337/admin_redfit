/**
 * Dashboard, Overview tab: what the period's sales cost (PRICING-3, owner 2 Jan 2027: "show costs too in dashbaord").
 *
 * The figures are the profitability funnel's (insights `domain/profit.rs`, `GET /panels/profitability`), the same ones
 * Analytics shows step by step, here without GST so the product cost at PTS can be taken off. Nothing is worked out
 * again: this block only groups the server's own costs. Asked for once the block is near, and only for a person who may
 * read the accounts.
 *
 * What is not known is said, never shown as zero: items without a PTS, parcels without a charge, and the costs no
 * source in the store records for a sale (rent, salaries, advertising, a marketplace's commission).
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { usePanelStats } from '../panelAnalytics/usePanelStats';
import { ChartCard, KpiTile, SplitBar, Unavailable } from '../panelAnalytics/Kit';
import { SERIES } from '../panelAnalytics/vizTheme';
import InfoTip from '@/components/common/InfoTip';
import { fmtRupees } from '@/lib/money';
import { type Figures, PTS_HINT, gaps, hasGoods } from '../analytics/ProfitFunnel';
import type { ChannelCostFigures } from '@/lib/channelCosts';
import type { PanelRange } from './periods';
import { BlockTitle, fmtPct } from './shared';

const n = (v: unknown) => Number(v ?? 0) || 0;

/** Each cost kind keeps its colour slot whatever its size. `unknown` counts what has no figure yet: a kind with
 *  nothing but those is not known, never a zero. */
const KINDS: Array<[key: string, name: string, of: (f: Figures) => number, unknown: (f: Figures) => number]> = [
  ['goods', 'Products', (f) => n(f.goods?.cost) + n(f.goods?.lost), () => 0],
  ['shipping', 'Delivery', (f) => n(f.costs.shipping.without_gst),
    (f) => n(f.costs.shipping.unpriced) + n(f.costs.shipping.orders_without_parcel)],
  ['rto', 'Parcels that came back', (f) => n(f.costs.rto?.without_gst),
    (f) => n(f.costs.rto?.waiting) + n(f.costs.rto?.returning) + n(f.costs.rto?.not_stated)],
  ['gateway', 'Payment gateway', (f) => n(f.costs.gateway.without_gst), (f) => n(f.costs.gateway.fee_unknown)],
  ['cod', 'Cash on delivery charges', (f) => n(f.costs.cod.without_gst), (f) => n(f.costs.cod.orders_charge_unknown)],
  ['other', 'Other courier deductions', (f) => n(f.costs.other_deductions), () => 0],
];

export const CostsBlock: React.FC<{
  range: PanelRange;
  enabled: boolean;
  /** The estimated commission and fees of every channel with rates set (`channel_total.costs`), else null. */
  channelCosts: ChannelCostFigures | null;
  /** Some connected channels have no rates set, so the estimate is not the whole of it. */
  costsIncomplete: boolean;
}> = ({ range, enabled, channelCosts, costsIncomplete }) => {
  const { data: f, loading, error } = usePanelStats<Figures>('profitability', range, enabled);
  if (!enabled) return null;
  if (error) {
    return <div className="space-y-2"><BlockTitle>Costs and profit</BlockTitle><Unavailable>{error}</Unavailable></div>;
  }
  if (!f?.sales) {
    return (
      <div className="space-y-2" data-testid="costs-block">
        <BlockTitle>Costs and profit</BlockTitle>
        <p className="text-sm text-gray-500" role="status">{loading ? 'Loading costs...' : 'No figures for this period.'}</p>
      </div>
    );
  }
  const goods = hasGoods(f);
  const kept = n(f.sales.kept_total) - n(f.gst.on_sales.total);
  const all = KINDS.map(([key, name, of, unknown], i) => ({ key, name, value: of(f), unknown: unknown(f) > 0, color: SERIES[i] }))
    .filter((r) => r.key !== 'goods' || goods);
  const rows = all.filter((r) => r.value !== 0 || !r.unknown);
  const notKnown = all.filter((r) => r.value === 0 && r.unknown).map((r) => r.name);
  const left = goods ? n(f.left.after_goods) : n(f.left.without_gst);
  const spent = kept - left;
  const missing = [
    !goods && n(f.orders.kept) > 0 && 'Product cost: no item sold in this period has a purchase price (PTS).',
    channelCosts
      ? `Marketplace commission and fees, estimated at ${fmtRupees(channelCosts.total)}${costsIncomplete || channelCosts.partial ? ' for the accounts with rates set only' : ''}: take them off the profit above.`
      : 'Marketplace commission and fees: not set on the Channels page.',
    'Rent, salaries and advertising.',
    ...gaps(f, false),
  ].filter((t): t is string => !!t);

  return (
    <div className="space-y-2" data-testid="costs-block">
      <BlockTitle aside={<Link className="text-blue-700 hover:underline" to="/analytics">See every step</Link>}>Costs and profit</BlockTitle>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile testId="tile-kept-sales" label="Sales kept, without GST" value={fmtRupees(kept)}
          sub="Cancelled, returned and lost orders left out; orders not delivered yet are in" />
        <KpiTile testId="tile-costs" label="Costs" value={fmtRupees(spent)}
          sub={kept > 0 ? `${fmtPct((spent / kept) * 100)} of sales kept` : undefined} />
        <KpiTile testId="tile-profit" className="col-span-2"
          label={goods ? <>Profit after these costs <InfoTip text={PTS_HINT} /></> : 'Left before product cost'}
          value={<span className={left < 0 ? 'text-bad-ink' : undefined}>{fmtRupees(left)}</span>}
          sub={kept > 0 ? `${fmtPct((left / kept) * 100)} of sales kept` : undefined} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <ChartCard title="Where the costs went" sub="Without GST" testId="chart-costs" dim={loading}>
          <SplitBar label="Costs" rows={rows} format={(v) => fmtRupees(v)} />
          {notKnown.length > 0 && <p className="mt-2 text-sm text-gray-700">Not known yet: {notKnown.join(', ')}.</p>}
        </ChartCard>
        <ChartCard title="Not taken off yet" testId="costs-missing" dim={loading}>
          <ul className="list-disc space-y-1 pl-4 text-sm text-gray-700">{missing.map((t) => <li key={t}>{t}</li>)}</ul>
        </ChartCard>
      </div>
    </div>
  );
};
