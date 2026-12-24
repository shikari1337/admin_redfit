import React, { useEffect, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Truck } from 'lucide-react';
import { shipmentsAPI, errorText } from '../../services/api';
import { formatCarrierWhen, isoDaysFromToday, todayIso } from '../../utils/date';
import PickupModal from './PickupModal';
import { providerLabel, providerOf, shipmentAwb, shipmentMatches } from './shipmentFacts';

/**
 * PICKUP-ALL-1 (owner, 4 Dec 2026: "schedule all pickup asap ... add option for bulk pickup in growship all at once,
 * not just the shown on page"): asks the courier to collect EVERY parcel the tab and filters match, on every page.
 *
 * The board is read page by page, asking for its largest page (growcord-rs ship api/shipments.rs BOARD_CAPS, 100 a
 * page) and counting pages at the size the server answered (it clamps a larger one); the read stops on an empty page
 * or once the answered total is reached (PICKUP-ALL-1 FU4). When fewer parcels were read than that total, the confirm
 * and the summary say how many of how many (FU3). The window starts on the store's next pickup day (PickupModal, FU2).
 * The parcels are then grouped by carrier and warehouse, the way pickup-bulk groups them (api/shipments.rs pickup_bulk),
 * and each group goes in ONE pickup-bulk call, so a courier is asked once per place and day, never once per page.
 * One call takes at most 200 parcels (api/shipments.rs MAX_BULK); a group larger than that is not asked here and the
 * summary says so. The date and slot come from the pickup window the ticked parcels use (PickupModal: no slot that is
 * over, no day in the past); the confirm names the day and slot, and the day the courier was asked for is the one the
 * server answers.
 *
 * One run at a time in the whole admin (review 1 F1): the run's state lives here at module level, not in the button, so
 * a button mounted again (another tab, another page and back) shows the run still going, stays disabled and keeps the
 * last summary; `inFlight` stops a second run from starting while one is sending.
 */
const PAGE_SIZE = 100;
const MAX_PER_CALL = 200;
const MAX_PAGES = 100;

/** The board's filters, as Shipments.tsx sends them (no page or limit). */
export interface PickupAllFilters {
  tab?: string;
  status?: string;
  warehouseId?: string;
  shippingProvider?: any;
  startDate?: string;
  endDate?: string;
  q?: string;
  courierName?: string;
  /** The Growcord Ship board's "Failed delivery, not followed up yet" filter (TICKET-DESK-24 A4). */
  followUp?: 'due';
}

interface Props {
  /** True on Ready to Pick: the button, its window and the last summary. Elsewhere only a run in flight is shown. */
  active: boolean;
  /** How many parcels the tab and filters match (the board's own total, not this page). */
  total: number;
  filters: PickupAllFilters;
  /** Set when the server does not search the board: each page read is searched here for these words. */
  localQuery?: string;
  providerNames?: Record<string, string>;
  /** Read the board and its counts again. */
  onDone: () => void;
}

interface Group { key: string; provider: string; warehouse: string; ids: string[]; names: string[] }
interface Failure { name: string; message: string }
interface Summary {
  asked: number;
  already: number;
  failed: Failure[];
  skipped: string[];
  days: string[];
  hints: string[];
}

const rowsOf = (r: any): any[] =>
  Array.isArray(r) ? r : Array.isArray(r?.shipments) ? r.shipments : Array.isArray(r?.data) ? r.data : Array.isArray(r?.data?.shipments) ? r.data.shipments : [];
const idOf = (s: any): string => String(s?._id ?? s?.id ?? '');
const nameOf = (s: any): string => String(s?.shipmentNumber ?? s?.shipment_number ?? idOf(s));
const warehouseOf = (s: any): { id: string; name: string } => {
  const w = s?.warehouseId ?? s?.warehouse_id ?? s?.warehouse;
  if (w && typeof w === 'object') return { id: String(w.id ?? w._id ?? ''), name: String(w.name ?? w.code ?? '') };
  return { id: w ? String(w) : '', name: '' };
};
/** The carrier reference a pickup asks with (api/shipments.rs carrier_document_id): Shiprocket's shipment id, else the waybill. */
const hasCarrierRef = (s: any): boolean => {
  if (providerOf(s) === 'shiprocket') {
    const p = s?.providerData ?? s?.provider_data ?? {};
    return !!(p.carrier_shipment_id ?? p.carrierShipmentId);
  }
  return !!shipmentAwb(s);
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** A pickup day in words, read as the calendar day it is (formatCarrierWhen), with today or tomorrow said. */
const dayWords = (iso: string): string => {
  const d = formatCarrierWhen(iso, iso);
  if (iso === todayIso()) return `today, ${d}`;
  if (iso === isoDaysFromToday(1)) return `tomorrow, ${d}`;
  return d;
};

interface RunState { running: boolean; progress: string; summary: Summary | null; error: string | null }
let runState: RunState = { running: false, progress: '', summary: null, error: null };
let inFlight = false;
const listeners = new Set<(s: RunState) => void>();
const setRun = (patch: Partial<RunState>) => {
  runState = { ...runState, ...patch };
  listeners.forEach((l) => l(runState));
};
function useRunState(): RunState {
  const [s, setS] = useState<RunState>(runState);
  useEffect(() => {
    listeners.add(setS);
    setS(runState);
    return () => { listeners.delete(setS); };
  }, []);
  return s;
}
/** True while Ask pickup for all is sending (Shipments.tsx holds back tick and schedule meanwhile). */
export const usePickupAllRunning = (): boolean => useRunState().running;


const PickupAllButton: React.FC<Props> = ({ active, total, filters, localQuery, providerNames, onDone }) => {
  const st = useRunState();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [notes, setNotes] = useState('');
  // The board and its counts are read again when a run ends, by whichever board is on screen then.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const wasRunning = useRef(st.running);
  useEffect(() => {
    if (wasRunning.current && !st.running && st.summary) onDoneRef.current();
    wasRunning.current = st.running;
    // Only the end of a run matters; the summary is read from the same state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.running]);

  const start = () => {
    if (inFlight || runState.running) return;
    setRun({ summary: null, error: null });
    setDate(todayIso());
    setSlot('');
    setNotes('');
    setOpen(true);
  };

  /** Every parcel the tab and filters match, page by page; also how many the board said there were. */
  const readAll = async (): Promise<{ rows: any[]; read: number; expected: number }> => {
    const out: any[] = [];
    const seen = new Set<string>();
    let expected = total;
    // The page size the server answered (it clamps the one asked for); pages are counted at that size.
    let pageSize = PAGE_SIZE;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      setRun({ progress: `Reading the parcels: ${seen.size.toLocaleString('en-IN')} of ${expected.toLocaleString('en-IN')}` });
      const r: any = await shipmentsAPI.getAll({ ...filters, page, limit: PAGE_SIZE });
      const rows = rowsOf(r);
      const pg = r?.pagination ?? r?.data?.pagination;
      const t = Number(pg?.total);
      if (Number.isFinite(t)) expected = t;
      const l = Number(pg?.limit);
      if (Number.isFinite(l) && l > 0) pageSize = l;
      if (rows.length === 0) break;
      for (const s of rows) {
        const id = idOf(s);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!localQuery || shipmentMatches(s, localQuery)) out.push(s);
      }
      if (seen.size >= expected || page * pageSize >= expected) break;
    }
    return { rows: out, read: seen.size, expected };
  };

  const run = async () => {
    // One run at a time, whichever button was pressed (a second press or a button mounted again cannot start another).
    if (inFlight) return;
    inFlight = true;
    setOpen(false);
    setRun({ running: true, progress: '', summary: null, error: null });
    try {
      const { rows, read, expected } = await readAll();
      const skipped: string[] = [];
      const groups: Group[] = [];
      let manual = 0;
      const noRef: string[] = [];
      for (const s of rows) {
        const provider = providerOf(s);
        if (!provider || provider === 'manual') { manual += 1; continue; }
        if (!hasCarrierRef(s)) { noRef.push(nameOf(s)); continue; }
        const w = warehouseOf(s);
        const key = `${provider}|${w.id}`;
        const g = groups.find((x) => x.key === key);
        if (g) { g.ids.push(idOf(s)); g.names.push(nameOf(s)); }
        else groups.push({ key, provider, warehouse: w.name, ids: [idOf(s)], names: [nameOf(s)] });
      }
      // FU3: fewer unique parcels read than the board answered (the list moved while it was read).
      const partRead = read < expected
        ? `${read.toLocaleString('en-IN')} of ${plural(expected, 'parcel was', 'parcels were')} read; press again after this run for the rest.`
        : '';
      if (partRead) skipped.push(partRead);
      if (manual) skipped.push(`${plural(manual, 'parcel goes', 'parcels go')} by your own carrier: there is no courier pickup to ask for.`);
      if (noRef.length) skipped.push(`${plural(noRef.length, 'parcel has', 'parcels have')} no waybill yet, so the courier cannot be asked: ${noRef.join(', ')}`);
      const tooBig = groups.filter((g) => g.ids.length > MAX_PER_CALL);
      for (const g of tooBig) {
        skipped.push(`${plural(g.ids.length, 'parcel', 'parcels')} of ${providerLabel(g.provider, providerNames)}${g.warehouse ? ` from ${g.warehouse}` : ''} were not asked: one ask takes at most ${MAX_PER_CALL}. Tick them in parts instead.`);
      }
      const send = groups.filter((g) => g.ids.length <= MAX_PER_CALL);
      const count = send.reduce((n, g) => n + g.ids.length, 0);
      if (count === 0) {
        setRun({ summary: { asked: 0, already: 0, failed: [], skipped: skipped.length ? skipped : ['No parcel here is waiting for a courier pickup.'], days: [], hints: [] } });
        return;
      }
      const notAsked = rows.length - count;
      // Review 1 F2: the day and slot are named, so a day left on today by habit is seen before anything is sent.
      const ok = window.confirm(
        `Ask the courier to collect ${plural(count, 'parcel', 'parcels')} on ${dayWords(date)}, ${slot.replace(/\s+-\s+/, ' to ')}?` +
        (notAsked ? `\n\n${plural(notAsked, 'parcel is', 'parcels are')} left out (the summary says why).` : '') +
        (partRead ? `\n\n${partRead}` : ''),
      );
      if (!ok) return;
      const result: Summary = { asked: 0, already: 0, failed: [], skipped, days: [], hints: [] };
      for (let i = 0; i < send.length; i += 1) {
        const g = send[i];
        setRun({ progress: `Asking ${providerLabel(g.provider, providerNames)}${g.warehouse ? ` at ${g.warehouse}` : ''} for ${plural(g.ids.length, 'parcel', 'parcels')} (${i + 1} of ${send.length})` });
        try {
          const res: any = await shipmentsAPI.schedulePickupBulk(g.ids, {
            scheduledDate: date,
            pickupTimeSlot: slot || undefined,
            notes: notes || undefined,
          });
          // The api client unwraps {success,data}; the fields may be top level (as Shipments.tsx reads them).
          const data = res?.scheduled !== undefined ? res : (res?.data ?? {});
          const scheduled: any[] = Array.isArray(data?.scheduled) ? data.scheduled : [];
          const failed: any[] = Array.isArray(data?.failed) ? data.failed : [];
          for (const s of scheduled) {
            if (s?.alreadyScheduled) { result.already += 1; continue; }
            result.asked += 1;
            const day = s?.scheduledFor ? String(s.scheduledFor) : '';
            if (day && !result.days.includes(day)) result.days.push(day);
          }
          for (const f of failed) result.failed.push({ name: String(f?.shipmentNumber || f?.shipmentId || ''), message: String(f?.message || 'Pickup failed') });
          if (data?.hint && !result.hints.includes(String(data.hint))) result.hints.push(String(data.hint));
        } catch (e) {
          const message = errorText(e, 'The pickup could not be asked.');
          for (const name of g.names) result.failed.push({ name, message });
        }
      }
      setRun({ summary: result });
    } catch (e) {
      setRun({ error: errorText(e, 'The parcels could not be read.') });
    } finally {
      inFlight = false;
      setRun({ running: false, progress: '' });
    }
  };

  const summary = st.summary;
  // Refusals grouped by the courier's words, so 98 parcels refused for one reason read as one line.
  const refusals = summary
    ? summary.failed.reduce<Array<{ message: string; names: string[] }>>((acc, f) => {
        const hit = acc.find((a) => a.message === f.message);
        if (hit) hit.names.push(f.name);
        else acc.push({ message: f.message, names: [f.name] });
        return acc;
      }, [])
    : [];

  // Away from Ready to Pick only a run still sending is shown, so nobody starts the same parcels from elsewhere.
  if (!active) {
    if (!st.running) return null;
    return (
      <Card className="mb-4 border-amber-200 bg-amber-50/50 shadow-sm">
        <CardContent className="p-3 text-sm text-amber-900">Asking for all pickups: {st.progress || 'Working...'}</CardContent>
      </Card>
    );
  }
  // Stays mounted after a run empties the tab, so its summary is still read; with nothing waiting and nothing to say, nothing shows.
  if (total === 0 && !st.running && !summary && !st.error) return null;

  return (
    <>
      <Card className="mb-4 border-amber-200 bg-amber-50/50 shadow-sm">
        <CardContent className="p-4 space-y-2">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <p className="text-sm text-amber-900">
              {st.running
                ? st.progress || 'Working...'
                : `${plural(total, 'parcel is', 'parcels are')} waiting for a courier pickup with these filters, on every page.`}
            </p>
            <Button size="sm" className="gap-1.5" onClick={start} disabled={st.running || total === 0}>
              <Truck className="h-3.5 w-3.5" />
              {st.running ? 'Asking...' : `Ask pickup for all ${total.toLocaleString('en-IN')} waiting`}
            </Button>
          </div>
          {st.error && <p className="text-sm text-red-600">{st.error}</p>}
          {summary && (
            <div className="rounded-md border bg-white p-3 text-sm space-y-1">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">
                  Pickup asked for {plural(summary.asked, 'parcel', 'parcels')}
                  {summary.already ? `, ${plural(summary.already, 'was', 'were')} already scheduled` : ''}
                  {summary.failed.length ? `, ${plural(summary.failed.length, 'was', 'were')} refused` : ''}.
                </p>
                <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setRun({ summary: null })}>Close</button>
              </div>
              {summary.days.length > 0 && (
                <p>Pickup day the courier was asked for: {summary.days.map((d) => formatCarrierWhen(d, d)).join(', ')}</p>
              )}
              {refusals.map((r) => (
                <div key={r.message} className="text-red-700">
                  <p>{plural(r.names.length, 'parcel', 'parcels')} refused: {r.message}</p>
                  <p className="text-xs">{r.names.join(', ')}</p>
                </div>
              ))}
              {summary.hints.map((h, i) => <p key={`hint-${i}`} className="text-amber-800">{h}</p>)}
              {summary.skipped.map((s, i) => <p key={`skip-${i}`} className="text-muted-foreground">{s}</p>)}
            </div>
          )}
        </CardContent>
      </Card>
      <PickupModal
        isOpen={open}
        isBulk
        shipmentCount={total}
        onClose={() => setOpen(false)}
        onSubmit={run}
        pickupDate={date}
        pickupTimeSlot={slot}
        pickupNotes={notes}
        onDateChange={setDate}
        onTimeSlotChange={setSlot}
        onNotesChange={setNotes}
        isSubmitting={st.running}
      />
    </>
  );
};

export default PickupAllButton;
