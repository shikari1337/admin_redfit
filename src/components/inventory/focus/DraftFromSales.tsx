import React, { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { api } from '@/services/api';
import { payload } from '@/lib/unwrap';
import { useAuth } from '@/contexts/AuthContext';
import { canOpenPath } from '@/lib/routePermissions';
import { errorField } from '@/lib/v2/erp';
import { ConfirmDialog, ErrorNote, Notice } from '@/pages/panels/erp/shared';
import { cn } from '@/lib/utils';
import {
  count, focusParams, plural, readAllRows, readFocus, errorText,
  type FocusFilters, type FocusKnobs, type FocusRow,
} from '@/lib/inventoryFocus';

/**
 * RESTOCK-PO-1, Reorder, From sales: tick products (a tick on each row of the list, FocusTable `pick`; "Tick every
 * product in this list" as the shortcut), set the units, and make one DRAFT purchase order per brand
 * (`POST /reorder/draft-pos` with `lines`, make api/reorder.rs DraftBody). A product with no supplier is linked to its
 * brand from the ERP at its PTS by the server. Drafts only: nothing is sent to a supplier. Nothing here asks the
 * server until a person presses a button.
 */

/** The most lines one draft takes (make api/reorder.rs DRAFT_LINES_MAX). */
export const DRAFT_LINES_MAX = 500;
/** The most units one line orders (make api/reorder.rs DRAFT_UNITS_MAX). */
export const DRAFT_UNITS_MAX = 100000;

const PO_ROUTE = '/panel/purchasing';
const WHO = 'Only staff with Purchasing: manage, in a store with the Purchasing and Inventory modules on, can make draft orders. An owner can add it to a role.';

/* ── Ticked products ────────────────────────────────────────────────────── */

export interface DraftPick {
  row: FocusRow;
  /** The units as typed; starts at the suggested units. */
  units: string;
}

export interface DraftPicks {
  /** In the order they were ticked. */
  list: DraftPick[];
  size: number;
  isPicked: (r: FocusRow) => boolean;
  /** Tick or untick one product; a tick past the cap is ignored. */
  toggle: (r: FocusRow, on: boolean) => void;
  /** Tick these rows, stopping at the cap: how many were ticked, and how many the cap left out. */
  add: (rows: FocusRow[]) => { added: number; full: number };
  setUnits: (variationId: string, units: string) => void;
  /** Untick these products. */
  drop: (variationIds: string[]) => void;
  clear: () => void;
}

/** The suggested units as the box starts, or empty when nothing sold (a person types a number then). */
const startUnits = (r: FocusRow): string => {
  const n = Number(r.suggest_units);
  return r.suggest_units !== null && r.suggest_units !== undefined && Number.isFinite(n) && n >= 1
    ? String(Math.min(DRAFT_UNITS_MAX, Math.ceil(n)))
    : '';
};

/** Typed units as the whole number the server takes (1 to 100,000), or null. */
export function unitsOf(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= DRAFT_UNITS_MAX ? n : null;
}

/** What is wrong with typed units, in plain words, or ''. */
function unitsProblem(text: string): string {
  const t = text.trim();
  if (!t) return 'Type the units';
  if (!/^\d+$/.test(t)) return 'A whole number';
  const n = Number(t);
  if (n < 1) return 'At least 1';
  if (n > DRAFT_UNITS_MAX) return `At most ${count(DRAFT_UNITS_MAX)}`;
  return '';
}

/** The ticked products of From sales, kept across groups and pages (at most 500, the server's cap). */
export function useDraftPicks(): DraftPicks {
  // The ref is the truth between renders, so "add" can say at once how many it ticked.
  const ref = useRef<Map<string, DraftPick>>(new Map());
  const [picks, setPicks] = useState<Map<string, DraftPick>>(ref.current);
  const commit = (next: Map<string, DraftPick>) => { ref.current = next; setPicks(next); };

  return useMemo<DraftPicks>(() => ({
    list: Array.from(picks.values()),
    size: picks.size,
    isPicked: (r) => picks.has(r.variation_id),
    toggle: (r, on) => {
      const next = new Map(ref.current);
      if (on) {
        if (!r.variation_id || next.has(r.variation_id) || next.size >= DRAFT_LINES_MAX) return;
        next.set(r.variation_id, { row: r, units: startUnits(r) });
      } else if (!next.delete(r.variation_id)) return;
      commit(next);
    },
    add: (rows) => {
      const next = new Map(ref.current);
      let added = 0;
      let full = 0;
      for (const r of rows) {
        if (!r.variation_id || next.has(r.variation_id)) continue;
        if (next.size >= DRAFT_LINES_MAX) { full += 1; continue; }
        next.set(r.variation_id, { row: r, units: startUnits(r) });
        added += 1;
      }
      if (added) commit(next);
      return { added, full };
    },
    setUnits: (id, units) => {
      const p = ref.current.get(id);
      if (!p) return;
      commit(new Map(ref.current).set(id, { ...p, units }));
    },
    drop: (ids) => {
      const next = new Map(ref.current);
      let changed = false;
      for (const id of ids) changed = next.delete(id) || changed;
      if (changed) commit(next);
    },
    clear: () => { if (ref.current.size) commit(new Map()); },
  }), [picks]);
}

/* ── The server's answer ────────────────────────────────────────────────── */

interface DraftPo { poId: string; vendorName: string; lineCount: number; units: number; mappedNow: number }
interface DraftSkip { variationId: string; sku: string; reason: string }
interface DraftAnswer { pos: DraftPo[]; skipped: DraftSkip[] }

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** `{createdPos, skipped}` (make views/reorder.rs DraftPosView), read with its snake twin as well. */
function draftAnswer(d: any): DraftAnswer {
  return {
    pos: arr(d?.createdPos ?? d?.created_pos).map((p) => ({
      poId: String(p?.poId ?? p?.po_id ?? ''),
      vendorName: String(p?.vendorName ?? p?.vendor_name ?? ''),
      lineCount: Number(p?.lineCount ?? p?.line_count) || 0,
      units: Number(p?.units) || 0,
      mappedNow: Number(p?.mappedNow ?? p?.mapped_now) || 0,
    })),
    skipped: arr(d?.skipped).map((s) => ({
      variationId: String(s?.variationId ?? s?.variation_id ?? ''),
      sku: String(s?.sku ?? ''),
      reason: String(s?.reason ?? ''),
    })),
  };
}

/** The product a refusal's field names (`lines[3].units`), from the lines as sent, or ''. */
function productOfField(e: unknown, sent: DraftPick[]): string {
  const m = /^lines\[(\d+)\]/.exec(errorField(e));
  const p = m ? sent[Number(m[1])] : undefined;
  return p ? `${p.row.name} (${p.row.sku})` : '';
}

/* ── The block ──────────────────────────────────────────────────────────── */

const DraftFromSales: React.FC<{
  picks: DraftPicks;
  /** The knobs and filters the list on view uses, so "Tick every" reads the same rows in the same order. */
  sent: Partial<FocusKnobs>;
  filters: FocusFilters;
  /** Rows in the list on view (0 before the first answer). */
  total: number;
  ready: boolean;
}> = ({ picks, sent, filters, total, ready }) => {
  const { hasPerm, canAccess } = useAuth();
  // The server's own gates (make api/reorder.rs draft route): purchasing.manage, Inventory and Purchasing modules.
  const canDraft = hasPerm('purchasing.manage') && canAccess('purchasing') && canAccess('inventory');
  const poLink = canOpenPath(PO_ROUTE, hasPerm, canAccess);

  const [tickBusy, setTickBusy] = useState(false);
  const [tickNote, setTickNote] = useState('');
  const [tickError, setTickError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<(DraftAnswer & { names: Map<string, string> }) | null>(null);
  const [failed, setFailed] = useState<{ error: unknown; product: string } | null>(null);
  // "Only those without units": the products lacking units when it was chosen, so a row stays while it is typed in.
  const [only, setOnly] = useState<Set<string> | null>(null);

  const lines = picks.list;
  const missing = lines.filter((p) => unitsOf(p.units) === null);
  const unitsTotal = lines.reduce((s, p) => s + (unitsOf(p.units) ?? 0), 0);
  const shown = only ? lines.filter((p) => only.has(p.row.variation_id)) : lines;
  const canSend = canDraft && lines.length > 0 && missing.length === 0 && !busy;

  /** Every row of the list on view, through the same focus read in pages, up to the server's 500. */
  const tickEvery = async () => {
    setTickBusy(true); setTickNote(''); setTickError('');
    try {
      const all = await readAllRows<FocusRow>((limit, offset) => readFocus(focusParams(sent, filters, limit, offset)), DRAFT_LINES_MAX);
      const { added, full } = picks.add(all.rows);
      const notes: string[] = [added ? `Ticked ${plural(added, 'product', 'products')}.` : 'Every product read from this list is already ticked.'];
      if (all.cut) notes.push(`This list holds ${count(all.total)} products; one draft takes at most ${count(DRAFT_LINES_MAX)}, so the first ${count(all.rows.length)} in this order were read.`);
      if (full) notes.push(`${plural(full, 'product was', 'products were')} not ticked: at most ${count(DRAFT_LINES_MAX)} ticked products in all.`);
      setTickNote(notes.join(' '));
    } catch (e) {
      setTickError(errorText(e, 'Could not read the list.'));
    } finally { setTickBusy(false); }
  };

  const send = async () => {
    const asked = lines;
    const body = asked.map((p) => ({ variation_id: p.row.variation_id, units: unitsOf(p.units) as number }));
    setBusy(true); setFailed(null); setAnswer(null);
    try {
      const a = draftAnswer(payload(await api.post('/reorder/draft-pos', { lines: body })));
      const names = new Map(asked.map((p) => [p.row.variation_id, `${p.row.name} (${p.row.sku})`]));
      setAnswer({ ...a, names });
      const left = new Set(a.skipped.map((s) => s.variationId));
      picks.drop(asked.map((p) => p.row.variation_id).filter((id) => !left.has(id)));
      setOnly(null);
    } catch (e) {
      setFailed({ error: e, product: productOfField(e, asked) });
    } finally { setBusy(false); setConfirm(false); }
  };

  const mapped = answer ? answer.pos.reduce((s, p) => s + p.mappedNow, 0) : 0;

  return (
    <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-testid="reorder-from-sales-draft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm text-gray-700">
          <span className="font-semibold text-gray-900">Draft orders</span>
          {lines.length > 0
            ? <>: {plural(lines.length, 'product', 'products')} ticked, {plural(unitsTotal, 'unit', 'units')}</>
            : ': tick products, set the units, then make one draft order per brand'}
          <InfoTip className="ml-1" text={`One draft order per brand. Products with no supplier are linked to their brand from the ERP at its PTS. Drafts only: nothing is sent to anyone until you send it from Purchase orders. One draft takes at most ${count(DRAFT_LINES_MAX)} products, 1 to ${count(DRAFT_UNITS_MAX)} units each.`} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="outline" size="sm" onClick={tickEvery} disabled={!canDraft || tickBusy || !ready || total === 0}
            data-testid="reorder-from-sales-tick-every">
            {tickBusy ? 'Reading the list' : 'Tick every product in this list'}
          </Btn>
          {lines.length > 0 && (
            <Btn variant="ghost" size="sm" onClick={() => { picks.clear(); setOnly(null); setTickNote(''); }} disabled={busy}>Clear ticks</Btn>
          )}
          <Btn size="sm" onClick={() => setConfirm(true)} disabled={!canSend} data-testid="reorder-from-sales-make-drafts">
            {busy ? 'Making drafts' : 'Make draft orders'}
          </Btn>
          {!canDraft && <InfoTip text={WHO} />}
        </div>
      </div>

      {tickNote && <div className="text-xs text-gray-600">{tickNote}</div>}
      {tickError && <div className="text-xs text-red-700">{tickError}</div>}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-800">
          <span>{plural(missing.length, 'ticked product has', 'ticked products have')} no units yet: type a number for each before making the drafts.</span>
          <button type="button" className="font-medium underline" onClick={() => setOnly(only ? null : new Set(missing.map((p) => p.row.variation_id)))}>
            {only ? 'Show every ticked product' : 'Show only those'}
          </button>
        </div>
      )}

      {failed && (
        <div className="space-y-1">
          <ErrorNote error={failed.error} what="Making draft orders from sales" />
          {failed.product && <div className="text-xs text-red-700">Product: {failed.product}</div>}
        </div>
      )}

      {answer && (
        <div className="space-y-2" data-testid="reorder-from-sales-draft-result">
          {answer.pos.length > 0 ? (
            <Notice tone="good" title={`Made ${plural(answer.pos.length, 'draft order', 'draft orders')}, one per brand. Nothing was sent.`}>
              <ul className="space-y-0.5">
                {answer.pos.map((p) => (
                  <li key={p.poId} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="min-w-0 truncate font-medium" title={p.vendorName}>{p.vendorName || 'Supplier'}</span>
                    <span>{plural(p.lineCount, 'product', 'products')}, {plural(p.units, 'unit', 'units')}</span>
                    {poLink && p.poId && <Link to={`${PO_ROUTE}?po=${encodeURIComponent(p.poId)}`} className="font-medium underline">Open this order</Link>}
                  </li>
                ))}
              </ul>
              <p>
                {mapped > 0
                  ? `${plural(mapped, 'product was', 'products were')} linked to their brand now, at the ERP PTS. Change a link on Thresholds & vendors.`
                  : 'No product needed a new link to its brand.'}
              </p>
            </Notice>
          ) : (
            <Notice tone="warn" title="No draft order was made." />
          )}
          {answer.skipped.length > 0 && (
            <Notice tone="warn" title={`${plural(answer.skipped.length, 'product was', 'products were')} left out. They stay ticked: set a supplier on Thresholds & vendors, then try again.`}>
              <ul className="max-h-40 space-y-0.5 overflow-y-auto">
                {answer.skipped.map((s) => (
                  <li key={s.variationId} className="break-words">
                    <span className="font-medium">{answer.names.get(s.variationId) || s.sku || s.variationId}</span>: {s.reason}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      )}

      {lines.length > 0 ? (
        <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200" data-testid="reorder-from-sales-ticked">
          {shown.map((p) => {
            const r = p.row;
            const problem = unitsProblem(p.units);
            return (
              <li key={r.variation_id} className={cn('flex flex-wrap items-center gap-2 px-3 py-2 text-sm', problem && 'bg-amber-50')}>
                <input type="checkbox" checked onChange={() => picks.toggle(r, false)} disabled={busy}
                  aria-label={`Untick ${r.name}`} className="h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-gray-900" title={r.name}>{r.name}</div>
                  <div className="truncate text-xs text-gray-500" title={[r.sku, r.variant, r.brand].filter(Boolean).join(', ')}>
                    <span className="font-mono">{r.sku}</span>{r.variant ? `, ${r.variant}` : ''}{r.brand ? `, ${r.brand}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-xs text-gray-500">
                    {r.suggest_units === null || r.suggest_units === undefined ? 'No sales yet' : `Suggested ${count(r.suggest_units)}`}
                  </span>
                  <input type="number" inputMode="numeric" min={1} max={DRAFT_UNITS_MAX} step={1} value={p.units}
                    onChange={(e) => picks.setUnits(r.variation_id, e.target.value)} disabled={busy}
                    aria-label={`Units of ${r.name}`} aria-invalid={problem ? true : undefined}
                    className={cn('h-8 w-24 rounded-md border bg-white px-2 text-right text-sm tabular-nums',
                      problem ? 'border-amber-400' : 'border-gray-200')} />
                  {problem && <span className="w-24 text-xs text-amber-800">{problem}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="text-xs text-gray-500">
          No product is ticked. Tick products in the list below, or tick every product in this list at once, then change the units here.
        </div>
      )}

      <ConfirmDialog open={confirm} title="Make draft orders" confirmLabel="Make draft orders" busy={busy}
        confirmDisabled={!canSend} onClose={() => setConfirm(false)} onConfirm={send}>
        <p className="font-medium text-gray-900">{plural(lines.length, 'product', 'products')}, {plural(unitsTotal, 'unit', 'units')} in all.</p>
        <p>One draft order per brand.</p>
        <p>Products with no supplier are linked to their brand from the ERP at its PTS.</p>
        <p>Drafts only: nothing is sent to anyone. You review and send each order from Purchase orders.</p>
      </ConfirmDialog>
    </div>
  );
};

export default DraftFromSales;
