/**
 * One date control for a list (GS-DATES-1, owner 6 Dec 2026: "add date option to sort and filter range and always set
 * to current month but add option to cutoms day and other"): the dashboard's period presets and custom range
 * (components/dashboard/PeriodPicker.tsx, periods.ts) and a date sort, kept in the address by useUrlFilters
 * (pages/payments/common.tsx) so a reload or a shared link keeps them. A list opens on This month, newest first,
 * unless the page asks for another default. Days are the store's own (periods.ts reads todayIso()).
 */
import React, { useCallback, useMemo } from 'react';
import InfoTip from '@/components/common/InfoTip';
import { PeriodPicker } from '@/components/dashboard/PeriodPicker';
import { PERIODS, addDays, endOfMonth, periodByKey, type PanelRange } from '@/components/dashboard/periods';
import { SelectInput } from '@/components/erp';
import { useUrlFilters } from '@/pages/payments/common';
import { cn } from '@/lib/utils';

export type DateSort = 'newest' | 'oldest';

/** The address keys the control keeps: the period's key, a custom range's two days, the sort. */
const KEYS = ['period', 'from', 'to', 'sort'] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: the YYYY-MM-DD shape, and the same day back from the calendar (2026-02-31 is not one). */
const isDay = (d: string) => DAY.test(d) && addDays(d, 0) === d;

export interface PeriodFilterOptions {
  /** The period a list opens on (a key of periods.ts PERIODS); This month when not given. */
  defaultPeriod?: string;
  /** The order a list opens on; newest first when not given. */
  defaultSort?: DateSort;
  /** This month runs to the month's last day instead of today (a list of days asked ahead, such as pickups). */
  wholeMonth?: boolean;
}

/**
 * The period and sort in force: `period` (a preset key or 'custom'), `custom` (the custom range, else null), `range`
 * (what PeriodPicker shows), `from` and `to` (YYYY-MM-DD, '' when open: All time has neither), `sort`, the two
 * setters, and `rangeOf` (the days each preset stands for on this list). A key in the address that is not a known
 * period, a custom range that is not two real days in order, or an unknown sort falls back to the default.
 */
export function usePeriodFilter({ defaultPeriod = 'month', defaultSort = 'newest', wholeMonth = false }: PeriodFilterOptions = {}) {
  const [values, set] = useUrlFilters(KEYS, { period: defaultPeriod, sort: defaultSort });
  const customOk = values.period === 'custom' && isDay(values.from) && isDay(values.to) && values.from <= values.to;
  const known = values.period === 'custom' ? customOk : PERIODS.some((p) => p.key === values.period);
  const period = known ? values.period : defaultPeriod;
  const sort: DateSort = values.sort === 'oldest' || values.sort === 'newest' ? values.sort : defaultSort;

  /** The days a preset stands for on this list (its menu row shows them too): with wholeMonth, This month to its end. */
  const rangeOf = useCallback((key: string): PanelRange => {
    const r = periodByKey(key).range();
    return wholeMonth && key === 'month' && r.from ? { ...r, to: endOfMonth(r.from) } : r;
  }, [wholeMonth]);
  const preset: PanelRange = period === 'custom' ? { from: values.from, to: values.to } : rangeOf(period);
  const from = preset.from ?? '';
  const to = preset.to ?? '';
  const range = useMemo<PanelRange>(() => ({ ...(from ? { from } : {}), ...(to ? { to } : {}) }), [from, to]);
  const custom = useMemo<PanelRange | null>(
    () => (period === 'custom' ? { from: values.from, to: values.to } : null),
    [period, values.from, values.to],
  );

  const setPeriod = useCallback((key: string, c?: PanelRange) => {
    if (key === 'custom') set({ period: 'custom', from: c?.from ?? '', to: c?.to ?? '' });
    else set({ period: key, from: '', to: '' });
  }, [set]);
  const setSort = useCallback((s: DateSort) => set({ sort: s }), [set]);

  return { period, custom, range, from, to, sort, setPeriod, setSort, rangeOf };
}

export type PeriodFilter = ReturnType<typeof usePeriodFilter>;

/**
 * The control itself: the period picker and a Sort select (Newest first, Oldest first), with an (i) tip for what the
 * period and the sort apply to on this page. `onChange` runs before any change (a list goes back to its first page).
 * `disabled` makes both unusable (a tab whose list has no dates); the caller greys it with the rest of its row, so it
 * is greyed once (the board's filter row is greyed on To book). `maxDay` is PeriodPicker's: the last day a custom range
 * may pick, '' for none. The menu rows show each preset's days as this list applies them (`rangeOf`).
 */
export const PeriodSortBar: React.FC<{
  filter: PeriodFilter;
  label?: React.ReactNode;
  tip?: React.ReactNode;
  onChange?: () => void;
  disabled?: boolean;
  maxDay?: string;
  className?: string;
}> = ({ filter, label, tip, onChange, disabled = false, maxDay, className }) => (
  <div className={cn('flex min-w-0 flex-col gap-1', className)}>
    {label && (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-600">
        {label}
        {tip && <InfoTip text={tip} />}
      </span>
    )}
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <fieldset disabled={disabled} className="flex min-w-0 flex-wrap items-center gap-2">
        <PeriodPicker
          value={filter.period}
          range={filter.range}
          custom={filter.custom}
          maxDay={maxDay}
          rangeOf={filter.rangeOf}
          onChange={(key, c) => { onChange?.(); filter.setPeriod(key, c); }}
        />
        <SelectInput
          value={filter.sort}
          onChange={(e) => { onChange?.(); filter.setSort(e.target.value === 'oldest' ? 'oldest' : 'newest'); }}
          aria-label="Sort by date"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </SelectInput>
      </fieldset>
      {!label && tip && <InfoTip text={tip} />}
    </div>
  </div>
);
