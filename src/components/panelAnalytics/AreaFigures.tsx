import React, { useMemo } from 'react';
import DateRangeBar, { previousRange, useDateRange, type PanelRange, type Preset } from './DateRangeBar';
import { usePanelStats, type ExtraParams } from './usePanelStats';
import { KpiTile, Unavailable, type TileDelta } from './Kit';
import { fmtMoneyShort } from './vizTheme';
import { compareLabel, periodByKey } from '../dashboard/periods';
import { fmtRupees } from '@/lib/money';
import { todayIso } from '@/utils/date';
import { cn } from '@/lib/utils';

/**
 * One area's figures (ADMIN-BUILD-1 PLAN section 3.1, lane FIGURES-KIT-1): 3 to 6 figures from the area's insights
 * panel on its main page, each with its change against the previous period of the same length, each opening the list
 * filtered to the rows behind it. Money is the server's figure as it came; the strip works out only the change.
 *
 *   const dates = useDateRange('30d');
 *   const panel = useAreaPanel('orders', dates.range);
 *   <AreaFigures dates={dates} loading={panel.loading} error={panel.error} status={panel.status} figures={[
 *     { key: 'orders', label: 'Orders', value: panel.now?.summary?.orders, previous: panel.before?.summary?.orders,
 *       to: '/orders' },
 *   ]} />
 *
 * A page that gives useDateRange its own presets passes the same presets here.
 */

export type DateRangeState = ReturnType<typeof useDateRange>;

export type FigureKind = 'count' | 'money' | 'percent';

export interface AreaFigure {
  /** Stable key; the tile's test id is `figure-<key>`. */
  key: string;
  label: React.ReactNode;
  /** This period's figure as the server sent it (a number or a numeric string); null or undefined when it has none. */
  value: number | string | null | undefined;
  /** The same figure for the previous period of the same length; null or undefined gives the tile no change line. */
  previous?: number | string | null;
  /** How it prints: a count, rupees (the panels' unit), or a percentage whose change is in points. Default count. */
  kind?: FigureKind;
  /** Prints the figure another way (days, minor units); the change is still worked out from the two numbers. */
  format?: (value: number) => React.ReactNode;
  /** Which way is good news. Default up; cancellations, returns and costs pass down. */
  goodWhen?: TileDelta['goodWhen'];
  /** The list behind the figure, filtered to its rows (an in-app route). */
  to?: string;
  /** The list link's spoken name when the label is not plain text (for example a label with an (i)). */
  linkLabel?: string;
  sub?: React.ReactNode;
  spark?: Array<number | null> | null;
  /**
   * The words the tile shows in place of a figure when this figure's own source could not be read (a figure the page
   * reads apart from the strip's panel), so a failed read never looks like nothing to count. Unset: the strip's own.
   */
  unavailable?: string;
}

/** A figure as a finite number, or null when there is none (never a 0 that looks real). */
function figureNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function figureText(f: AreaFigure, n: number): React.ReactNode {
  if (f.format) return f.format(n);
  if (f.kind === 'money') return <span title={fmtRupees(n)}>{fmtMoneyShort(n)}</span>;
  if (f.kind === 'percent') return `${n.toFixed(1)}%`;
  return n.toLocaleString('en-IN');
}

/** previousRange, with none for a range that ends before it starts (a custom range typed the wrong way round). */
function earlierPeriod(range: PanelRange): PanelRange | null {
  if (range.from && range.to && range.from > range.to) return null;
  return previousRange(range);
}

/**
 * The change line's period for the CURRENT range, in the dashboard's words (dashboard/periods.ts compareLabel):
 * "vs 25 Oct to 23 Nov", and "vs all of yesterday" for today, which is still running. Empty for all time.
 */
export function comparedWith(range: PanelRange): string {
  const runningDay = !!range.from && range.from === range.to && range.to === todayIso();
  return compareLabel(periodByKey(runningDay ? 'today' : 'custom'), earlierPeriod(range));
}

/**
 * Asks one insights panel twice, for the range and for the previous period of the same length (the pattern of
 * pages/analytics/AnalyticsDashboard.tsx), through the shared panel reads and their short memory. The shared read keeps
 * its last answer through a refetch and through a failure, so: `now` is null once the current read has failed (never
 * the last period's figures shown as this one's), and `before` is null for all time, while either read is in flight,
 * and when either read has failed (a change is never worked out across two unrelated periods).
 */
export function useAreaPanel<T = any>(panel: string, range: PanelRange, enabled = true, extra?: ExtraParams) {
  const now = usePanelStats<T>(panel, range, enabled, extra);
  const prevRange = useMemo(() => earlierPeriod(range), [range.from, range.to]);
  const earlier = usePanelStats<T>(panel, prevRange ?? {}, enabled && prevRange !== null, extra);
  const failed = !!now.error;
  const before = prevRange && !failed && !now.loading && !earlier.loading && !earlier.error ? earlier.data : null;
  return {
    now: failed ? null : now.data,
    before,
    previousRange: prevRange,
    loading: now.loading,
    error: now.error,
    status: now.status,
  };
}

const COLUMNS: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-4',
  5: 'md:grid-cols-3 xl:grid-cols-5',
  6: 'md:grid-cols-3 xl:grid-cols-6',
};

export const AreaFigures: React.FC<{
  figures: AreaFigure[];
  /** The page's date range (useDateRange): the strip shows the date range bar above its figures. */
  dates?: DateRangeState;
  /** The presets the page gave useDateRange, when not the shared set. */
  presets?: Preset[];
  /** The period the figures cover, when the page has its own range control and passes no `dates`. */
  range?: PanelRange;
  title?: string;
  /** The current read is in flight: figures already shown stay, dimmed, until it answers. */
  loading?: boolean;
  /** The read behind the figures failed: once it is not retrying, no tile shows a figure, and the strip says so. */
  error?: string | null;
  /** The failed read's HTTP status (403: the role may not read this panel). */
  status?: number | null;
  className?: string;
  testId?: string;
}> = ({ figures, dates, presets, range, title, loading, error, status, className, testId }) => {
  const r = dates?.range ?? range ?? {};
  const vs = useMemo(() => comparedWith(r), [r.from, r.to]);
  const failed = !!error && !loading;
  const refused = status === 403;
  const missing = loading ? 'Loading...' : refused ? 'Your role cannot see this' : error ? 'Could not be read' : 'No figure yet';
  const dim = !!loading && figures.some((f) => figureNumber(f.value) !== null);
  return (
    <section className={cn('space-y-3', className)} data-testid={testId} aria-label={title}>
      {(title || dates) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title ? <h2 className="text-sm font-semibold text-gray-500">{title}</h2> : <span />}
          {dates && (
            <DateRangeBar preset={dates.preset} onPreset={dates.setPreset} custom={dates.custom} onCustom={dates.setCustom}
              presets={presets} />
          )}
        </div>
      )}
      {failed && (
        <Unavailable className="text-bad-ink">
          {refused ? 'Your role cannot see these figures.' : 'These figures could not be read just now. Change the dates or open the page again to retry.'}
        </Unavailable>
      )}
      <div aria-busy={loading || undefined}
        className={cn('grid grid-cols-2 gap-3 transition-opacity duration-200 sm:gap-4', COLUMNS[figures.length] ?? 'md:grid-cols-3',
          dim && 'opacity-50')}>
        {figures.map((f) => {
          const cur = failed ? null : figureNumber(f.value);
          const before = figureNumber(f.previous);
          const delta: TileDelta | null = cur !== null && before !== null && vs
            ? { current: cur, previous: before, label: vs, goodWhen: f.goodWhen, mode: f.kind === 'percent' ? 'points' : 'relative' }
            : null;
          return (
            <KpiTile key={f.key} testId={`figure-${f.key}`} label={f.label} to={f.to} linkLabel={f.linkLabel} sub={f.sub}
              spark={failed ? null : f.spark} value={cur === null ? undefined : figureText(f, cur)}
              unavailable={cur === null ? (f.unavailable ?? missing) : undefined} delta={delta} />
          );
        })}
      </div>
    </section>
  );
};

export default AreaFigures;
