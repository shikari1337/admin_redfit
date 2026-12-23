import React from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { THead, Th, TBody, Tr, Td, EmptyRow, StatusChip, TableSkeleton } from '@/components/erp';
import { FilterChip } from '@/components/sales/ListChrome';
import InfoTip from '@/components/common/InfoTip';
import { fmtRupees } from '@/lib/money';
import { cn } from '@/lib/utils';
import {
  GROUP_INFO, TONE_MARK, count, coverText, dayText, nextStep,
  type FocusRow, type FocusSort, type SortDir,
} from '@/lib/inventoryFocus';
import type { Tone } from '@/components/erp/StatusChip';
import { DRAFT_LINES_MAX, type DraftPicks } from './draftPicks';

/**
 * The Product focus list, as a table on a desk and as cards on a phone. Two shapes of columns: `focus` (what the
 * product does on the website and what to do about it) and `buy` (Reorder, From sales: how many to buy).
 * Nothing here fetches; a row opens the product drawer through `onOpen`. With `pick` (RESTOCK-PO-1, Reorder, From
 * sales) each row also carries a tick box for the draft orders; without it the table renders exactly as before.
 */

export type FocusTableVariant = 'focus' | 'buy';

/**
 * The chip tone of a group's colour (kit tokens: bad, warn, good; the rest calm). The chip kit has no blue, so every
 * group chip also carries its colour mark (`TONE_MARK`), the same mark the Stock desk lines use.
 */
export const chipTone = (t: Tone): 'bad' | 'warn' | 'good' | undefined =>
  (t === 'red' ? 'bad' : t === 'amber' ? 'warn' : t === 'green' ? 'good' : undefined);

/** A row of on and off chips with counts, scrolling sideways on a phone with the counts in view. */
export const ChipRow: React.FC<{
  label: string;
  chips: Array<{ key: string; label: string; count?: number; tone?: Tone; title?: string }>;
  value: string;
  onChange: (key: string) => void;
  testId?: string;
}> = ({ label, chips, value, onChange, testId }) => (
  <div role="group" aria-label={label} data-testid={testId}
    className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
    {chips.map((c) => (
      <span key={c.key} title={c.title} className="shrink-0">
        <FilterChip on={value === c.key} tone={c.tone ? chipTone(c.tone) : undefined} count={c.count} onClick={() => onChange(c.key)}>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {c.tone && <span aria-hidden className={`h-2 w-2 shrink-0 rounded-sm ${TONE_MARK[c.tone]}`} />}
            {c.label}
          </span>
        </FilterChip>
      </span>
    ))}
  </div>
);

interface Col {
  key: string;
  label: string;
  num?: boolean;
  sort?: FocusSort;
  tip?: string;
  cell: (r: FocusRow) => React.ReactNode;
}

const Sub: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="text-xs font-normal text-gray-500">{children}</div>
);

const productCol: Col = {
  key: 'product', label: 'Product', sort: 'name',
  cell: (r) => (
    <div className="min-w-0 max-w-[20rem]">
      <div className="truncate font-medium text-gray-900" title={r.name}>{r.name}</div>
      <div className="truncate text-xs text-gray-500" title={[r.sku, r.variant, r.brand].filter(Boolean).join(', ')}>
        <span className="font-mono">{r.sku}</span>{r.variant ? `, ${r.variant}` : ''}{r.brand ? `, ${r.brand}` : ''}
      </div>
    </div>
  ),
};

const groupCol: Col = {
  key: 'group', label: 'Focus',
  cell: (r) => {
    const g = GROUP_INFO[r.group];
    return g ? <StatusChip status={r.group} tone={g.tone} label={g.short} className="whitespace-nowrap" /> : null;
  },
};

const stockCol: Col = {
  key: 'stock', label: 'Stock', num: true, sort: 'stock',
  cell: (r) => <span className={cn(r.stock <= 0 && 'font-semibold text-red-700')}>{count(r.stock)}</span>,
};

const coverCol: Col = {
  key: 'cover', label: 'Sells out in', num: true, sort: 'cover_days',
  tip: 'How long the stock lasts at the pace it sold in these days.',
  cell: (r) => <span className="whitespace-nowrap">{coverText(r)}</span>,
};

const visitsCol: Col = {
  key: 'visits', label: 'Visits', num: true, sort: 'visits',
  tip: 'Visits that opened the product. Below, visits that added it to a cart.',
  cell: (r) => <>{count(r.visits)}<Sub>{count(r.cart_visits)} to cart</Sub></>,
};

const lastSaleCol: Col = {
  key: 'last_sold', label: 'Last sale', sort: 'last_sold',
  cell: (r) => <span className="whitespace-nowrap">{r.last_sold ? dayText(r.last_sold) : <span className="text-gray-400">Never</span>}</span>,
};

const COLUMNS: Record<FocusTableVariant, Col[]> = {
  focus: [
    productCol, groupCol, stockCol,
    {
      key: 'sold', label: 'Sold', num: true, sort: 'units',
      tip: 'Units sold in these days. Below, the sales.',
      cell: (r) => <>{count(r.units)}<Sub>{fmtRupees(r.sales)}</Sub></>,
    },
    coverCol, visitsCol,
    {
      key: 'search', label: 'In search', num: true, sort: 'search_visits',
      tip: 'Visits shown it in search results. Below, visits that opened it from a search.',
      cell: (r) => <>{count(r.search_visits)}<Sub>{count(r.search_opens)} opened</Sub></>,
    },
    lastSaleCol,
    { key: 'next', label: 'What to do', cell: (r) => <span className="text-gray-700">{nextStep(r)}</span> },
  ],
  buy: [
    productCol, groupCol, stockCol,
    {
      key: 'per_day', label: 'Sold a day', num: true, sort: 'units',
      tip: 'Units sold a day on average in these days. Below, the units sold.',
      cell: (r) => <>{r.per_day === null || r.per_day === undefined ? '0' : r.per_day.toFixed(r.per_day < 10 ? 1 : 0)}<Sub>{count(r.units)} sold</Sub></>,
    },
    coverCol,
    {
      key: 'suggest', label: 'Suggested units', num: true, sort: 'suggest_units',
      tip: 'Enough for the days of sales set in Thresholds, less the stock you have, rounded up.',
      cell: (r) => (r.suggest_units === null || r.suggest_units === undefined
        ? <span className="text-xs text-gray-500">No sales yet</span>
        : <span className="font-semibold text-gray-900">{count(r.suggest_units)}</span>),
    },
    visitsCol, lastSaleCol,
  ],
};

export const FocusTable: React.FC<{
  rows: FocusRow[];
  variant?: FocusTableVariant;
  loading?: boolean;
  /** Shown when there is no row. */
  empty: React.ReactNode;
  sort?: FocusSort | '';
  dir?: SortDir;
  onSort?: (sort: FocusSort) => void;
  onOpen: (row: FocusRow) => void;
  testId?: string;
  /** The ticked products of the draft orders: a tick column on a desk and a tick on each phone card. */
  pick?: DraftPicks<FocusRow>;
}> = ({ rows, variant = 'focus', loading, empty, sort, dir, onSort, onOpen, testId, pick }) => {
  const cols = COLUMNS[variant];
  // The table's width in columns: the tick column counts only when there is one.
  const span = cols.length + (pick ? 1 : 0);
  /** One row's tick box: it never opens the drawer, and it is off past the server's cap unless already ticked. */
  const tick = (r: FocusRow, p: DraftPicks<FocusRow>) => {
    const on = p.isPicked(r);
    const full = !on && p.size >= DRAFT_LINES_MAX;
    return (
      <input type="checkbox" checked={on} disabled={full} onChange={(e) => p.toggle(r, e.target.checked)}
        onClick={(e) => e.stopPropagation()} aria-label={`Tick ${r.name}`}
        title={full ? `At most ${count(DRAFT_LINES_MAX)} ticked products in one draft` : undefined}
        className="h-4 w-4 cursor-pointer disabled:cursor-not-allowed" />
    );
  };
  return (
    <div data-testid={testId}>
      {/* Desk: one table, at most nine columns. */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <THead sticky={false}>
            {pick && <Th className="w-10 px-3"><span className="sr-only">Ticked for the draft orders</span></Th>}
            {cols.map((c) => {
              const on = !!c.sort && sort === c.sort;
              return (
                <Th key={c.key} num={c.num} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {c.sort && onSort ? (
                    <button type="button" onClick={() => onSort(c.sort as FocusSort)}
                      className={cn('inline-flex items-center gap-1 font-semibold hover:text-gray-900', on && 'text-gray-900')}>
                      {c.label}
                      {on && (dir === 'asc' ? <ChevronUp className="h-3 w-3" aria-hidden /> : <ChevronDown className="h-3 w-3" aria-hidden />)}
                    </button>
                  ) : c.label}
                  {c.tip && <InfoTip text={c.tip} className="ml-1" />}
                </Th>
              );
            })}
          </THead>
          {loading && rows.length === 0 ? <TableSkeleton rows={8} cols={span} /> : (
            <TBody className={cn(loading && 'opacity-60 transition-opacity')}>
              {rows.length === 0 && <EmptyRow colSpan={span}>{empty}</EmptyRow>}
              {rows.map((r) => (
                <Tr key={r.variation_id || r.sku} className="cursor-pointer" onClick={() => onOpen(r)}>
                  {pick && <Td className="w-10 px-3" onClick={(e) => e.stopPropagation()}>{tick(r, pick)}</Td>}
                  {cols.map((c) => (
                    <Td key={c.key} num={c.num} className={c.key === 'product' ? 'max-w-[20rem]' : undefined}>
                      {c.key === 'product'
                        ? <button type="button" className="block min-w-0 max-w-full text-left" onClick={(e) => { e.stopPropagation(); onOpen(r); }}>{c.cell(r)}</button>
                        : c.cell(r)}
                    </Td>
                  ))}
                </Tr>
              ))}
            </TBody>
          )}
        </table>
      </div>

      {/* Phone: the same rows as cards; the figures that decide the group, then what to do. */}
      <ul className={cn('divide-y divide-gray-100 md:hidden', loading && 'opacity-60')}>
        {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-gray-500">{loading ? 'Loading' : empty}</li>}
        {rows.map((r) => {
          const g = GROUP_INFO[r.group];
          const card = (
              <button type="button" onClick={() => onOpen(r)} className={pick ? 'block w-full min-w-0 py-3 pl-2 pr-4 text-left' : 'block w-full px-4 py-3 text-left'}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="line-clamp-2 font-medium text-gray-900">{r.name}</div>
                    <div className="truncate text-xs text-gray-500"><span className="font-mono">{r.sku}</span>{r.variant ? `, ${r.variant}` : ''}</div>
                  </div>
                  {g && <StatusChip status={r.group} tone={g.tone} label={g.short} className="shrink-0 whitespace-nowrap" />}
                </div>
                <dl className="mt-2 grid grid-cols-4 gap-2 text-xs">
                  {[
                    ['Stock', count(r.stock)],
                    [variant === 'buy' ? 'Buy' : 'Sold', variant === 'buy' ? (r.suggest_units === null || r.suggest_units === undefined ? 'None' : count(r.suggest_units)) : count(r.units)],
                    ['Sells out in', coverText(r)],
                    ['Visits', count(r.visits)],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="truncate text-gray-500">{k}</dt>
                      <dd className="truncate font-medium tabular-nums text-gray-900">{v}</dd>
                    </div>
                  ))}
                </dl>
                {variant === 'focus' && nextStep(r) && <div className="mt-1.5 text-xs text-gray-700">{nextStep(r)}</div>}
              </button>
          );
          return pick ? (
            <li key={r.variation_id || r.sku} className="flex items-start">
              <label className="flex shrink-0 cursor-pointer items-center py-3.5 pl-4 pr-2">{tick(r, pick)}</label>
              {card}
            </li>
          ) : (
            <li key={r.variation_id || r.sku}>
              {card}
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default FocusTable;
