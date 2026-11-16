import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import DateRangeBar, { useDateRange } from '../../components/panelAnalytics/DateRangeBar';
import { ChartCard, CompareBars, KpiTile, TimeSeries, Unavailable } from '../../components/panelAnalytics/Kit';
import { SERIES } from '../../components/panelAnalytics/vizTheme';
import { Page, PageHeader, SectionCard } from '@/components/erp';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { Truck } from 'lucide-react';
import { formatDay } from '../../utils/date';
import {
  durationText, getCourierPanel, getPromisePanel, getStagesPanel, milliPct, tenthsDays,
  type PromiseDay, type ScorecardCell, type StageSpanStat,
} from '../../lib/v2/flow';

/**
 * Analytics > Order to dispatch (program FLOW, plan 35 sections 3.3 and 3.7): the three FLOW panels on the admin's own
 * panel kit. Time per stage against the store's target; how each courier performs; and the share of orders each
 * day that were sealed in time and left the same day. Every figure comes from the server
 * (`GET /api/v2/insights/panels/fulfilment-stages | courier-scorecard | promise-kept`, `reports.read`); the page only
 * arranges them and puts them in words.
 */

const SPAN_WORDS: Record<string, string> = {
  confirm: 'Placed to confirmed', assign: 'Confirmed to pick assigned', first_scan: 'Assigned to first scan', firstscan: 'Assigned to first scan',
  pick: 'Picking', pack: 'At the bench to sealed', label: 'Courier label ready', invoice: 'Invoice issued', total: 'Placed to ready for the courier',
};
const spanName = (s: StageSpanStat) => s.words ?? SPAN_WORDS[s.span.toLowerCase().replace(/[^a-z_]/g, '')] ?? s.span.replace(/_/g, ' ');

interface CourierRow { courier: string; parcels: number; delivered: number | null; rto: number | null; pickup: number | null; median: number | null; thin: boolean }

/** One row per courier from the all India cells (each parcel is in exactly one), weighted by parcels. */
function byCourier(cells: ScorecardCell[]): CourierRow[] {
  const national = cells.filter((c) => c.zone_level === 'national');
  const use = national.length ? national : cells.filter((c) => c.zone_level === 'state').length ? cells.filter((c) => c.zone_level === 'state') : cells;
  const m = new Map<string, { parcels: number; d: number; r: number; p: number; days: number; n: number }>();
  for (const c of use) {
    const k = c.courier_name || c.courier_code || 'unnamed';
    const w = c.parcels ?? 0;
    const x = m.get(k) ?? { parcels: 0, d: 0, r: 0, p: 0, days: 0, n: 0 };
    x.parcels += w; x.d += (c.delivered_pct_milli ?? 0) * w; x.r += (c.rto_pct_milli ?? 0) * w; x.p += (c.pickup_on_time_pct_milli ?? 0) * w;
    if (c.median_days_tenths !== null && c.median_days_tenths !== undefined) { x.days += c.median_days_tenths * w; x.n += w; }
    m.set(k, x);
  }
  return [...m.entries()].map(([courier, x]) => ({
    courier, parcels: x.parcels,
    delivered: x.parcels ? x.d / x.parcels : null, rto: x.parcels ? x.r / x.parcels : null, pickup: x.parcels ? x.p / x.parcels : null,
    median: x.n ? x.days / x.n : null, thin: x.parcels < 30,
  })).sort((a, b) => b.parcels - a.parcels);
}

const FulfilmentInsights: React.FC = () => {
  const { range, preset, setPreset, custom, setCustom } = useDateRange('30d');
  const stages = useLoad(() => getStagesPanel(range.from, range.to), [range.from, range.to]);
  const promise = useLoad(() => getPromisePanel(range.from, range.to), [range.from, range.to]);
  const courier = useLoad(() => getCourierPanel(500), []);

  const couriers = useMemo(() => byCourier(courier.data?.rows ?? []), [courier.data]);
  const days: PromiseDay[] = promise.data ?? [];
  const placed = days.reduce((n, d) => n + d.placed, 0);
  const kept = days.reduce((n, d) => n + d.kept, 0);
  const sealed = days.reduce((n, d) => n + d.sealed_in_time, 0);
  const handed = days.reduce((n, d) => n + d.handed_over_same_day, 0);
  const pct = (n: number) => (placed ? `${((n / placed) * 100).toFixed(1)}%` : '-');
  const series = days.map((d) => ({ bucket: d.day, percent: d.percent_milli === null || d.percent_milli === undefined ? null : d.percent_milli / 1000 }));

  return (
    <Page>
      <PageHeader
        icon={Truck}
        title="Order to dispatch"
        description="How fast orders move from placed to ready for the courier, how each courier performs, and how many orders leave on time."
        actions={<Link to="/settings/order-automation" className="text-sm font-medium text-gray-900 underline underline-offset-2">Change the time targets</Link>}
      />
      <DateRangeBar preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} />

      <ChartCard
        title="Time per stage against the target"
        sub="The middle order, and the time 9 in 10 orders stay within, against what you set. Only orders that passed both ends of a stage count."
        table={{
          columns: [
            { key: 'name', label: 'Stage', align: 'left' },
            { key: 'count', label: 'Orders' },
            { key: 'median_secs', label: 'Middle order', format: (v) => durationText(v) },
            { key: 'p90_secs', label: '9 in 10 within', format: (v) => durationText(v) },
            { key: 'target_secs', label: 'Target', format: (v) => durationText(v) },
            { key: 'breaches', label: 'Over the alert time' },
          ],
          rows: (stages.data ?? []).map((s) => ({ ...s, name: spanName(s) })),
          empty: 'No order has passed through a timed stage in this period yet.',
        }}
      >
        {stages.loading && !stages.data ? <Loading label="Reading the stage times" /> : stages.error ? (
          <ErrorNote error={stages.error} what="The stage times" onRetry={() => void stages.reload()} />
        ) : (stages.data ?? []).length === 0 ? (
          <Unavailable>No order has passed through a timed stage in this period. Turn on the steps in Order automation and the times appear here.</Unavailable>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {(stages.data ?? []).map((s) => (
              <div key={s.span}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-gray-900">{spanName(s)}</span>
                  <span className="text-xs text-gray-500">{s.count} orders{s.breaches ? `, ${s.breaches} over the alert time` : ''}</span>
                </div>
                <CompareBars rows={[
                  { label: 'Middle order', value: s.median_secs ?? 0, text: durationText(s.median_secs) },
                  { label: '9 in 10 within', value: s.p90_secs ?? 0, text: durationText(s.p90_secs) },
                  { label: 'Target', value: s.target_secs, text: durationText(s.target_secs), muted: true },
                ]} />
              </div>
            ))}
          </div>
        )}
      </ChartCard>

      <ChartCard
        title="Promise kept, by day"
        sub="Of the orders placed each day: sealed within the total alert time, and handed to the courier the same day (before the cut-off, if you set one). Cancelled orders are left out."
        table={{
          columns: [
            { key: 'day', label: 'Day', align: 'left', format: (v) => formatDay(v, 'unknown day') },
            { key: 'placed', label: 'Placed' },
            { key: 'sealed_in_time', label: 'Sealed in time' },
            { key: 'handed_over_same_day', label: 'Left the same day' },
            { key: 'kept', label: 'Both' },
            { key: 'percent_milli', label: 'Promise kept', format: (v) => milliPct(v) },
          ],
          rows: days,
          empty: 'No order was placed in this period.',
        }}
      >
        {promise.loading && !promise.data ? <Loading label="Reading the promise kept" /> : promise.error ? (
          <ErrorNote error={promise.error} what="The promise kept" onRetry={() => void promise.reload()} />
        ) : days.length === 0 ? (
          <Unavailable>No order was placed in this period.</Unavailable>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <KpiTile label="Promise kept" value={pct(kept)} sub={`${kept} of ${placed} orders`} />
              <KpiTile label="Sealed in time" value={pct(sealed)} sub={`${sealed} orders`} />
              <KpiTile label="Left the same day" value={pct(handed)} sub={`${handed} orders`} />
              <KpiTile label="Orders placed" value={String(placed)} />
            </div>
            <TimeSeries data={series} granularity="day" percent height={240}
              series={[{ key: 'percent', name: 'Promise kept', color: SERIES[0], kind: 'line' }]} />
          </div>
        )}
      </ChartCard>

      <SectionCard
        title="How each courier performs"
        description="From your own parcels, all India, weighted by parcels. A courier with few parcels is marked thin: its figures can change a lot with one parcel."
      >
        {courier.loading && !courier.data ? <Loading label="Reading the courier scorecard" /> : courier.error ? (
          <ErrorNote error={courier.error} what="The courier scorecard" onRetry={() => void courier.reload()} />
        ) : couriers.length === 0 ? (
          <Unavailable>No courier has enough delivered or returned parcels yet. The scorecard is rebuilt every night and from Shipping settings.</Unavailable>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                  <th className="py-2 pr-3 font-medium">Courier</th>
                  <th className="px-2 text-right font-medium">Parcels</th>
                  <th className="px-2 text-right font-medium">Delivered</th>
                  <th className="px-2 text-right font-medium">Returned to you</th>
                  <th className="px-2 text-right font-medium">Picked up on time</th>
                  <th className="pl-2 text-right font-medium">Middle delivery time</th>
                </tr>
              </thead>
              <tbody>
                {couriers.map((c) => (
                  <tr key={c.courier} className="border-b border-gray-100 last:border-0">
                    <td className="py-2 pr-3 font-medium text-gray-900">{c.courier}{c.thin && <span className="ml-2 text-xs font-normal text-amber-700">thin data</span>}</td>
                    <td className="px-2 text-right tabular-nums">{c.parcels}</td>
                    <td className="px-2 text-right tabular-nums">{milliPct(c.delivered)}</td>
                    <td className="px-2 text-right tabular-nums">{milliPct(c.rto)}</td>
                    <td className="px-2 text-right tabular-nums">{milliPct(c.pickup)}</td>
                    <td className="pl-2 text-right tabular-nums">{tenthsDays(c.median)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-gray-500">
          Filter by state, payment method and parcel weight, and pause a courier, on <Link to="/settings/shipping" className="font-medium text-gray-900 underline">Shipping settings</Link>.
        </p>
      </SectionCard>
    </Page>
  );
};

export default FulfilmentInsights;
