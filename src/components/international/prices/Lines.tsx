/**
 * The lines of a price sheet and what a whole sheet holds (INTL-ADMIN-4): shared by the check report (Prices.tsx) and the
 * look at a waiting sheet (WaitingSheets.tsx). The summary is the server's count over EVERY line (price_sheet.rs
 * `PriceSheetSummary`); the lines are the first ones (at most 200, problems first) or a page read from the kept file.
 */
import React from 'react';
import { Chip, EmptyRow, StatusChip, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import { isMoney } from '@/lib/v2/money';
import type { SheetLine, SheetSummary } from '@/lib/v2/intlCheckout';
import { priceProblemWords, statusWords } from '../intlWords';
import { useAmounts } from '../useAmounts';

export const LineRow: React.FC<{ l: SheetLine }> = ({ l }) => {
  const fmt = useAmounts();
  return (
    <Tr>
      <Td muted className="tabular-nums">{l.line}</Td>
      <Td className="font-medium text-gray-900">{l.sku}</Td>
      <Td muted>{l.store}</Td>
      <Td muted>{[l.track, l.mode].filter(Boolean).map((w) => statusWords(w)).join(', ')}</Td>
      <Td num>{isMoney(l.price) ? fmt.money(l.price) : ''}</Td>
      <Td><StatusChip status={l.status} label={statusWords(l.status)} tone={l.status === 'problem' ? 'red' : l.status === 'needs_approval' ? 'amber' : l.status === 'ready' ? 'green' : 'neutral'} /></Td>
      <Td className="max-w-md text-xs text-gray-700">
        {l.reason}
        {l.problems.map((p, i) => <div key={i} className="text-red-700">{p.column ? `${p.column}: ` : ''}{p.message}</div>)}
      </Td>
    </Tr>
  );
};

export const LinesTable: React.FC<{ lines: readonly SheetLine[]; empty?: string }> = ({ lines, empty = 'No lines.' }) => (
  <TableShell maxHeight="28rem">
    <table className="w-full text-sm">
      <THead><Th>Line</Th><Th>SKU</Th><Th>Store</Th><Th>Track</Th><Th num>Price</Th><Th>Status</Th><Th>Reason</Th></THead>
      <TBody>
        {lines.length === 0 && <EmptyRow colSpan={7}>{empty}</EmptyRow>}
        {lines.map((l) => <LineRow key={l.line} l={l} />)}
      </TBody>
    </table>
  </TableShell>
);

/**
 * Lines by state, by problem (the sentence of a line that carries it, else plain words for its code), by factor, and the
 * lowest and highest price per store and track.
 */
export const SummaryView: React.FC<{ summary: SheetSummary; lines: readonly SheetLine[] }> = ({ summary, lines }) => {
  const fmt = useAmounts();
  const sentence = new Map<string, string>();
  lines.forEach((l) => l.problems.forEach((p) => { if (!sentence.has(p.code) && p.message) sentence.set(p.code, p.message); }));
  const problems = Object.entries(summary.by_problem_code ?? {});
  const factors = Object.entries(summary.by_factor ?? {});
  const ranges = summary.price_ranges ?? [];
  return (
    <div className="space-y-2 text-sm text-gray-800">
      <p className="text-xs font-semibold text-gray-600">What the whole sheet holds</p>
      {problems.length > 0 && (
        <div className="space-y-0.5">
          <p className="text-xs text-gray-600">Problems, counted over every line</p>
          {problems.map(([code, n]) => <p key={code} className="text-red-700">{n} {n === 1 ? 'line' : 'lines'}: {sentence.get(code) ?? priceProblemWords(code)}</p>)}
        </div>
      )}
      {factors.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-600">Lines by factor</span>
          {factors.map(([f, n]) => <Chip key={f}>{f}: {n}</Chip>)}
        </div>
      )}
      {ranges.length > 0 && (
        <TableShell>
          <table className="w-full text-sm">
            <THead><Th>Store</Th><Th>Track</Th><Th num>Lines with a price</Th><Th num>Lowest</Th><Th num>Highest</Th></THead>
            <TBody>
              {ranges.map((r) => (
                <Tr key={`${r.store_id}-${r.track}`}>
                  <Td className="font-medium text-gray-900">{r.store}</Td><Td muted>{statusWords(r.track)}</Td><Td num>{r.lines}</Td>
                  <Td num>{fmt.money(r.lowest)}</Td><Td num>{fmt.money(r.highest)}</Td>
                </Tr>
              ))}
            </TBody>
          </table>
        </TableShell>
      )}
    </div>
  );
};
