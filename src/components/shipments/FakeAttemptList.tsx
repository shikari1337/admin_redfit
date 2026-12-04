import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Flag, Loader2, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { errorText } from '../../services/api';
import { formatDateTime } from '../../utils/date';
import {
  type Complaint, type ComplaintCounts, type ComplaintFilter, type ComplaintList, type ComplaintOutcome,
  COMPLAINT_FILTERS, COMPLAINT_OUTCOMES, DELHIVERY_RAISE_ISSUE_MAX, delhiveryAwbBatches, isDelhiveryByHand,
} from '@/lib/fakeAttempt';
import { ComplaintChip, ComplaintHandBox, CopyButton, fakeAttemptAPI } from './FakeAttempt';
import { kindWords, providerLabel } from './shipmentFacts';

/**
 * The fake delivery attempts the store reported (lane FAKE-ATTEMPT-1), on the board's Failed Delivery tab beside the
 * queue of failed deliveries waiting for an answer: each complaint's state, and for a courier that takes complaints on
 * its own panel only, the words to copy, the panel and its steps, then Mark raised with the courier's ticket number and
 * Close with what the courier came to. Delhivery's Raise Issue takes up to 10 AWBs at a time, so its open ones copy in
 * tens. Read from `GET /api/v2/ship/ndr/complaints` only while this view is open.
 */

const PAGE = 50;
const MAX = 200;
const fmtTime = (iso: string | null | undefined) => (iso ? formatDateTime(iso, '') : '');
const countBadge = 'px-1.5 py-0 min-w-5 justify-center text-[10px]';

export type FailedDeliveryView = 'queue' | 'fake';

/**
 * The Failed Delivery tab's two views, as tabs with their counts like the board's status tabs: the failed deliveries
 * waiting for an answer, and the fake attempts reported (the open ones counted).
 */
export const FailedDeliverySwitch: React.FC<{
  view: FailedDeliveryView;
  onView: (v: FailedDeliveryView) => void;
  /** How many wait for an answer (the queue says it once read). */
  waiting: number | null;
  counts: ComplaintCounts | null;
}> = ({ view, onView, waiting, counts }) => (
  <Tabs value={view} onValueChange={(v) => onView(v === 'fake' ? 'fake' : 'queue')} className="mb-3 w-full overflow-x-auto">
    <TabsList className="h-auto min-h-9 flex-wrap justify-start border border-border px-1">
      <TabsTrigger value="queue" className="gap-1.5 px-3 text-xs">
        Waiting for an answer
        {waiting !== null && (
          <Badge variant={view === 'queue' ? 'default' : 'secondary'} className={countBadge}>{waiting.toLocaleString('en-IN')}</Badge>
        )}
      </TabsTrigger>
      <TabsTrigger value="fake" className="gap-1.5 px-3 text-xs" title={counts && counts.needs_hand > 0 ? `${counts.needs_hand} to raise by hand on the courier's panel` : undefined}>
        Fake attempts
        {counts && (
          <Badge variant={view === 'fake' ? 'default' : 'secondary'} className={countBadge}>{counts.open.toLocaleString('en-IN')}</Badge>
        )}
      </TabsTrigger>
    </TabsList>
  </Tabs>
);

/**
 * The open fake attempt counts for the switch, read while the Failed Delivery tab shows (`enabled`), once per
 * `refreshKey`; the list, when open, gives its own counts through the setter instead. A refusal leaves the count out.
 */
export function useComplaintCounts(enabled: boolean, carrier: string | undefined, refreshKey: number): [ComplaintCounts | null, (c: ComplaintCounts | null) => void] {
  const [counts, setCounts] = useState<ComplaintCounts | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fakeAttemptAPI.list({ status: 'open', page: 1, limit: 1, carrier })
      .then((r) => { if (live) setCounts(r.counts); })
      .catch(() => { if (live) setCounts(null); });
    return () => { live = false; };
  }, [enabled, carrier, refreshKey]);
  return [counts, setCounts];
}

interface Props {
  canManage: boolean;
  /** Opens the parcel's drawer. */
  onOpen: (shipmentId: string) => void;
  /** The board's carrier filter (or the Growcord Ship board's carrier): the list starts on it. */
  provider?: string;
  /** The store's carriers by code, for the courier filter. */
  providerNames?: Record<string, string>;
  /** Changes whenever the board was read again, so the list is read again too. */
  refreshKey?: number;
  /** The counts each read brought (the switch shows them). */
  onCounts?: (c: ComplaintCounts | null) => void;
  /** Called after a complaint changed here; the page then changes refreshKey so the list reads again. */
  onChanged?: () => void;
}

const FakeAttemptList: React.FC<Props> = ({ canManage, onOpen, provider, providerNames, refreshKey, onCounts, onChanged }) => {
  const [filter, setFilter] = useState<ComplaintFilter>('open');
  const [carrier, setCarrier] = useState(provider ?? '');
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<ComplaintList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  // The board's carrier filter changed: the list follows it.
  useEffect(() => { setCarrier(provider ?? ''); setLimit(PAGE); }, [provider]);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const r = await fakeAttemptAPI.list({ status: filter, carrier: carrier || undefined, page: 1, limit });
      if (mine !== seq.current) return;
      setList(r); setError(null);
      onCounts?.(r.counts);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(errorText(e, 'The fake attempts could not be read.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [filter, carrier, limit, onCounts]);

  useEffect(() => { read(); }, [read, refreshKey]);

  // A change here: the page reads again (and with it this list, through refreshKey); alone, the list reads itself.
  const changed = () => { if (onChanged) onChanged(); else read(); };

  // The courier filter: the store's carriers, and any carrier a complaint names.
  const carriers = useMemo(() => {
    const m = new Map<string, string>();
    for (const [id, name] of Object.entries(providerNames ?? {})) if (id !== 'manual') m.set(id, name);
    for (const c of list?.items ?? []) if (c.carrier && !m.has(c.carrier)) m.set(c.carrier, c.carrierName ?? providerLabel(c.carrier));
    if (carrier && !m.has(carrier)) m.set(carrier, providerLabel(carrier, providerNames));
    return [...m.entries()];
  }, [providerNames, list, carrier]);

  const batches = useMemo(() => delhiveryAwbBatches(list?.items ?? []), [list]);
  const delhiveryPanel = useMemo(() => (list?.items ?? []).find((c) => isDelhiveryByHand(c) && c.byHand?.panelUrl)?.byHand?.panelUrl ?? null, [list]);
  const counts = list?.counts ?? null;

  return (
    <div className="mb-4 rounded-lg border border-amber-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-amber-100 bg-amber-50 px-4 py-2.5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
          <Flag className="h-4 w-4" aria-hidden />
          Fake attempts reported
        </h3>
        <span className="text-xs text-amber-900/80">Report one from a failed try in the queue or in the parcel's details.</span>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <Select value={carrier || 'all'} onValueChange={(v) => { setCarrier(v === 'all' ? '' : v); setLimit(PAGE); }}>
            <SelectTrigger className="h-7 w-40 text-xs" aria-label="Courier">
              <SelectValue placeholder="All couriers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All couriers</SelectItem>
              {carriers.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => read()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Read again
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2" role="group" aria-label="Show">
        {COMPLAINT_FILTERS.map((f) => {
          const on = f.key === filter;
          const n = counts ? counts[f.key] : null;
          return (
            <Button
              key={f.key}
              type="button"
              size="sm"
              variant={on ? 'default' : 'outline'}
              aria-pressed={on}
              title={f.title}
              className="h-7 gap-1.5 px-2 text-xs"
              onClick={() => { setFilter(f.key); setLimit(PAGE); }}
            >
              {f.label}
              {n !== null && <Badge variant={on ? 'secondary' : 'neutral'} className={countBadge}>{n.toLocaleString('en-IN')}</Badge>}
            </Button>
          );
        })}
      </div>

      {batches.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-slate-50 px-4 py-2 text-xs">
          <span className="text-slate-700">
            Delhivery takes these on its own panel only (Support, Raise Issue), up to {DELHIVERY_RAISE_ISSUE_MAX} AWBs at a time.
          </span>
          {batches.map((b, k) => (
            <CopyButton
              key={k}
              text={b.join(', ')}
              label={batches.length === 1 ? `Copy ${b.length} AWB${b.length === 1 ? '' : 's'}` : `Copy AWBs ${k * DELHIVERY_RAISE_ISSUE_MAX + 1} to ${k * DELHIVERY_RAISE_ISSUE_MAX + b.length}`}
            />
          ))}
          {delhiveryPanel && (
            <a href={delhiveryPanel} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              Open Delhivery's panel
            </a>
          )}
        </div>
      )}

      {error && <p className="px-4 py-3 text-sm text-red-700" role="alert">{error}</p>}
      {!error && loading && !list && (
        <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the fake attempts...</p>
      )}
      {!error && list && list.items.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {filter === 'open' ? 'No open complaint about a fake attempt.' : 'Nothing here.'}
        </p>
      )}

      {list && list.items.length > 0 && (
        <ul className="divide-y">
          {list.items.map((c) => <ComplaintRow key={c.id} c={c} canManage={canManage} onOpen={onOpen} onChanged={changed} />)}
        </ul>
      )}

      {list && list.total > list.items.length && (
        <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
          <span>Showing {list.items.length} of {list.total}</span>
          {limit < MAX && (
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setLimit((l) => Math.min(MAX, l + PAGE))}>
              Show more
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

/** In flight: the job is sending it, nothing for a person to do yet. */
const inFlight = (s: string) => s === 'queued' || s === 'sending';

const ComplaintRow: React.FC<{ c: Complaint; canManage: boolean; onOpen: (id: string) => void; onChanged: () => void }> = ({ c, canManage, onOpen, onChanged }) => {
  const [mode, setMode] = useState<'raised' | 'close' | null>(null);
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState<ComplaintOutcome>('upheld');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const own = c.via === 'own';
  const open = c.status !== 'closed';
  // Raised by hand: a complaint this store raises on its own courier account (the server moves needs_hand to raised).
  const canRaise = canManage && own && c.status === 'needs_hand';
  // Closed with what the courier came to: never while it is being sent, and never for a Growcord Ship parcel (Growcord
  // Ship raises and closes those; the server answers 409).
  const canClose = canManage && own && open && !inFlight(c.status);
  const kind = c.tryKind ? kindWords(c.tryKind) : null;

  const start = (m: 'raised' | 'close') => { setMode(m); setRef(c.courierRef ?? ''); setNote(''); setOutcome('upheld'); setError(null); };

  const send = async () => {
    if (!mode) return;
    setBusy(true); setError(null);
    try {
      if (mode === 'raised') {
        await fakeAttemptAPI.raised(c.id, { ...(ref.trim() ? { courierRef: ref.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      } else {
        await fakeAttemptAPI.close(c.id, { outcome, ...(note.trim() ? { note: note.trim() } : {}) });
      }
      setMode(null);
      onChanged();
    } catch (e) {
      setError(errorText(e, mode === 'raised' ? 'It could not be marked raised.' : 'It could not be closed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="px-4 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button type="button" className="font-medium text-blue-700 hover:underline" onClick={() => c.shipmentId && onOpen(c.shipmentId)}>
              {c.orderNumber ? `Order ${c.orderNumber}` : c.awb ? `AWB ${c.awb}` : 'Shipment'}
            </button>
            {c.awb && c.orderNumber && <span className="text-xs tabular-nums text-muted-foreground">AWB {c.awb}</span>}
            {(c.carrierName || c.carrier) && <span className="text-muted-foreground">{c.carrierName ?? providerLabel(c.carrier)}</span>}
            <ComplaintChip complaint={c} />
          </div>
          <p className="text-xs">
            <span className="font-medium">{c.attempt !== null ? `Attempt ${c.attempt}` : 'Attempt not known'}</span>
            {fmtTime(c.tryAt) ? <span className="text-muted-foreground">, {fmtTime(c.tryAt)}</span> : null}
            {': '}{c.tryReason || 'no reason given'}
            {kind && <span className="text-muted-foreground"> ({kind})</span>}
          </p>
          {c.note && <p className="text-xs"><span className="text-muted-foreground">Note: </span>{c.note}</p>}
          <p className="text-xs text-muted-foreground">
            Reported{c.reportedBy ? ` by ${c.reportedBy}` : ''}{fmtTime(c.reportedAt) ? `, ${fmtTime(c.reportedAt)}` : ''}
            {c.reattemptAsked ? ', a re-attempt asked too' : c.reattemptInEscalation ? ', the complaint asks the courier to deliver again' : ''}
          </p>
          {(c.courierRef || c.raisedAt) && c.status !== 'raised' && (
            <p className="text-xs"><span className="text-muted-foreground">Raised: </span>{[c.courierRef ? `ref ${c.courierRef}` : null, fmtTime(c.raisedAt) || null].filter(Boolean).join(', ')}</p>
          )}
          {c.courierStatus && <p className="text-xs"><span className="text-muted-foreground">Courier's status: </span>{c.courierStatus}</p>}
          {c.courierAnswer && <p className="text-xs"><span className="text-muted-foreground">Courier answered: </span>{c.courierAnswer}</p>}
          {c.closedAt && fmtTime(c.closedAt) && <p className="text-xs text-muted-foreground">Closed {fmtTime(c.closedAt)}</p>}
          {c.lastError && open && <p className="text-xs text-red-700">Last try to send: {c.lastError}</p>}
          {(c.status === 'needs_hand' || c.status === 'failed') && <div className="pt-1"><ComplaintHandBox complaint={c} /></div>}
        </div>
        {(canRaise || canClose) && !mode && (
          <div className="flex shrink-0 flex-wrap gap-1.5 sm:flex-col sm:items-end">
            {canRaise && (
              <Button type="button" size="sm" className="h-7 px-2 text-xs" onClick={() => start('raised')}>Mark raised</Button>
            )}
            {canClose && (
              <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => start('close')}>Close</Button>
            )}
          </div>
        )}
      </div>

      {mode && (
        <div className="mt-2 grid gap-2 rounded-md border bg-slate-50 p-3 text-xs sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          {mode === 'raised' ? (
            <div className="grid gap-1">
              <Label htmlFor={`ref-${c.id}`} className="text-xs">Ticket number from the courier</Label>
              <Input id={`ref-${c.id}`} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="As the courier's panel shows it" autoComplete="off" className="h-8 text-xs" />
            </div>
          ) : (
            <div className="grid gap-1">
              <Label className="text-xs">What the courier came to</Label>
              <Select value={outcome} onValueChange={(v) => setOutcome(v as ComplaintOutcome)}>
                <SelectTrigger className="h-8 text-xs" aria-label="What the courier came to"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {COMPLAINT_OUTCOMES.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1">
            <Label htmlFor={`note-${c.id}`} className="text-xs">Note</Label>
            <Input id={`note-${c.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" autoComplete="off" className="h-8 text-xs" />
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" className="h-8 px-3 text-xs" onClick={send} disabled={busy}>
              {busy ? 'Saving...' : mode === 'raised' ? 'Mark raised' : 'Close it'}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setMode(null)} disabled={busy}>Cancel</Button>
          </div>
          {error && <p className="text-xs text-red-600 sm:col-span-3" role="alert">{error}</p>}
        </div>
      )}
    </li>
  );
};

export default FakeAttemptList;
