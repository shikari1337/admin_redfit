/**
 * Dashboard, Overview tab: Wallet (DASH-2JAN, owner 2 Jan 2027: "wallet and timeframe spends"). Below the fold, asked for
 * only once scrolled towards and only with `billing.read`:
 *   - the balance from the shared glance (`lib/walletGlance.ts`, the header chip's one read, no extra request);
 *   - what the wallet spent and took in over the period picked, by category and by store day
 *     (`GET /wallet/spend`, one grouped read of the wallet's legs on the server).
 * Categories are named by the wallet statement's one wording (`lib/walletCategory.ts`).
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { ChartCard, KpiTile, TimeSeries, Unavailable } from '../panelAnalytics/Kit';
import { SERIES, fmtBucket } from '../panelAnalytics/vizTheme';
import { useRangedGet } from '../panelAnalytics/usePanelStats';
import { fmtMajor } from '@/lib/money';
import { todayIso } from '@/utils/date';
import { walletCategoryText } from '@/lib/walletCategory';
import { useWalletGlance, walletShort } from '@/lib/walletGlance';
import { trackOf } from './FunnelBars';
import { type PanelRange, addDays, daysBetween, rangeLabel } from './periods';
import { BlockTitle, fmtInt } from './shared';

interface SpendLine { category: string; spent: number; added: number; legs: number }
interface SpendDay { day: string; spent: number; added: number }
interface Spend { currency: string; spent: number; added: number; lines: SpendLine[]; days: SpendDay[] }

/** The longest period whose days are drawn one by one (a longer one shows the days with a movement). */
const MAX_FILLED_DAYS = 93;

function everyDay(range: PanelRange, days: SpendDay[]): Array<SpendDay & { bucket: string }> {
  const rows = days.map((d) => ({ ...d, bucket: d.day }));
  if (!range.from || !range.to || daysBetween(range.from, range.to) + 1 > MAX_FILLED_DAYS) return rows;
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const out: Array<SpendDay & { bucket: string }> = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) out.push(byDay.get(d) ?? { day: d, bucket: d, spent: 0, added: 0 });
  return out;
}

export const WalletSpend: React.FC<{ range: PanelRange; enabled: boolean }> = ({ range, enabled }) => {
  const glance = useWalletGlance(enabled);
  const { data, error, status } = useRangedGet<Spend>('/wallet/spend', range, enabled);
  if (!enabled) return null;

  const cur = data?.currency ?? glance?.currency ?? 'INR';
  const money = (n: number | null | undefined) => fmtMajor(n ?? 0, cur);
  const short = walletShort(glance);
  const lines = (data?.lines ?? []).filter((l) => Number(l.spent) > 0 || Number(l.added) > 0);
  const top = Math.max(0, ...lines.map((l) => Number(l.spent) || 0));
  const dayRows = data ? everyDay(range, data.days ?? []) : [];
  // All time runs from the first movement to today, not over the days that had one.
  const first = range.from ?? dayRows[0]?.day;
  const spanDays = first ? Math.max(1, daysBetween(first, range.to ?? todayIso()) + 1) : 1;
  const perDay = data ? Number(data.spent) / Math.max(1, spanDays) : null;

  return (
    <div className="space-y-2" data-testid="wallet-spend">
      <BlockTitle aside={<Link to="/settings/wallet" className="text-xs font-medium text-brand-700 hover:underline">Open the wallet</Link>}>
        Wallet
      </BlockTitle>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile testId="tile-wallet-balance" label="Balance now"
          value={glance ? money(glance.balance) : undefined}
          unavailable={glance ? undefined : 'Reading the balance...'}
          sub={glance?.exists === false ? 'No wallet yet: it opens with the first charge or top-up' : glance ? (
            <span className={short ? 'font-medium text-bad-ink' : undefined}>
              {short ? 'Low: ' : ''}{money(glance.canSpend)} can be spent now
              {glance.usualDay !== null && glance.usualDay > 0 ? `; a usual day takes ${money(glance.usualDay)}` : ''}
            </span>
          ) : undefined} />
        {status === 404 ? (
          <Unavailable className="col-span-2 self-center lg:col-span-3">The wallet spend for a period needs the next server update.</Unavailable>
        ) : error ? (
          <Unavailable className="col-span-2 self-center lg:col-span-3">Could not read the wallet spend: {error}</Unavailable>
        ) : (
          <>
            <KpiTile testId="tile-wallet-spent" label={`Spent, ${rangeLabel(range)}`} value={data ? money(data.spent) : undefined}
              unavailable={data ? undefined : 'Reading...'} sub="Shipping, messages and every other charge" />
            <KpiTile testId="tile-wallet-added" label="Added" value={data ? money(data.added) : undefined}
              unavailable={data ? undefined : 'Reading...'} sub="Top-ups, refunds and credits" />
            <KpiTile testId="tile-wallet-per-day" label="Spent per day" value={perDay !== null ? money(perDay) : undefined}
              unavailable={data ? undefined : 'Reading...'} sub={`Over ${fmtInt(spanDays)} ${spanDays === 1 ? 'day' : 'days'}`} />
          </>
        )}
      </div>

      {data && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <ChartCard title="Spent per day" sub="What left the wallet each store day" testId="chart-wallet-days"
              table={{
                columns: [
                  { key: 'day', label: 'Day', format: (v) => fmtBucket(v, 'day') },
                  { key: 'spent', label: 'Spent', format: (v) => money(v) },
                  { key: 'added', label: 'Added', format: (v) => money(v) },
                ],
                rows: dayRows,
                footer: { day: 'Total', spent: data.spent, added: data.added },
                empty: 'Nothing moved in this period.',
              }}>
              {dayRows.length === 0 ? <Unavailable>Nothing moved in this period.</Unavailable> : (
                <TimeSeries data={dayRows} granularity="day" money height={220}
                  tooltipLabel={(b) => fmtBucket(b, 'day')}
                  series={[{ key: 'spent', name: 'Spent', color: SERIES[0], kind: 'bar', money: true }]} />
              )}
            </ChartCard>
          </div>
          <ChartCard title="By what it paid for" sub="The period's charges by category, the largest first" testId="list-wallet-categories">
            {lines.length === 0 ? <Unavailable>Nothing moved in this period.</Unavailable> : (
              <ul className="space-y-3 text-sm">
                {lines.map((l) => {
                  const spent = Number(l.spent) || 0;
                  const added = Number(l.added) || 0;
                  return (
                    <li key={l.category}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-gray-700">{walletCategoryText(l.category)}</span>
                        <span className="shrink-0 tabular-nums text-gray-900">{spent > 0 ? money(spent) : ''}</span>
                      </div>
                      {spent > 0 && (
                        <span className="mt-1 block h-1.5 rounded" style={{ background: trackOf(SERIES[0]) }} aria-hidden>
                          <span className="block h-1.5 rounded" style={{ width: `${top > 0 ? Math.max(2, (spent / top) * 100) : 0}%`, background: SERIES[0] }} />
                        </span>
                      )}
                      <div className="mt-0.5 text-xs text-gray-500">
                        {fmtInt(l.legs)} {Number(l.legs) === 1 ? 'movement' : 'movements'}
                        {added > 0 ? `, ${money(added)} added` : ''}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
};
