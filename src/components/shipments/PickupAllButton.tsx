import React, { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Truck } from 'lucide-react';
import { shipmentsAPI, errorText } from '../../services/api';
import { todayIso } from '../../utils/date';
import PickupModal from './PickupModal';
import { providerLabel, providerOf, shipmentAwb, shipmentMatches } from './shipmentFacts';

/**
 * PICKUP-ALL-1 (owner, 4 Dec 2026: "schedule all pickup asap ... add option for bulk pickup in growship all at once,
 * not just the shown on page"): asks the courier to collect EVERY parcel the tab and filters match, on every page.
 *
 * The board is read page by page at its largest page (growcord-rs ship api/shipments.rs BOARD_CAPS, 100 a page). The
 * parcels are then grouped by carrier and warehouse, the way pickup-bulk groups them (api/shipments.rs pickup_bulk),
 * and each group goes in ONE pickup-bulk call, so a courier is asked once per place and day, never once per page.
 * One call takes at most 200 parcels (api/shipments.rs MAX_BULK); a group larger than that is not asked here and the
 * summary says so. The date and slot come from the pickup window the ticked parcels use (PickupModal: no slot that is
 * over, no day in the past); the day the courier was asked for is the one the server answers.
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
}

interface Props {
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

const PickupAllButton: React.FC<Props> = ({ total, filters, localQuery, providerNames, onDone }) => {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [notes, setNotes] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setSummary(null);
    setError(null);
    setDate(todayIso());
    setSlot('');
    setNotes('');
    setOpen(true);
  };

  /** Every parcel the tab and filters match, page by page. */
  const readAll = async (): Promise<any[]> => {
    const out: any[] = [];
    const seen = new Set<string>();
    let expected = total;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      setProgress(`Reading the parcels: ${out.length.toLocaleString('en-IN')} of ${expected.toLocaleString('en-IN')}`);
      const r: any = await shipmentsAPI.getAll({ ...filters, page, limit: PAGE_SIZE });
      const rows = rowsOf(r);
      const t = Number((r?.pagination ?? r?.data?.pagination)?.total);
      if (Number.isFinite(t)) expected = t;
      for (const s of rows) {
        const id = idOf(s);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!localQuery || shipmentMatches(s, localQuery)) out.push(s);
      }
      if (rows.length < PAGE_SIZE || page * PAGE_SIZE >= expected) break;
    }
    return out;
  };

  const run = async () => {
    setOpen(false);
    setRunning(true);
    setError(null);
    setSummary(null);
    try {
      const rows = await readAll();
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
      if (manual) skipped.push(`${plural(manual, 'parcel goes', 'parcels go')} by your own carrier: there is no courier pickup to ask for.`);
      if (noRef.length) skipped.push(`${plural(noRef.length, 'parcel has', 'parcels have')} no waybill yet, so the courier cannot be asked: ${noRef.join(', ')}`);
      const tooBig = groups.filter((g) => g.ids.length > MAX_PER_CALL);
      for (const g of tooBig) {
        skipped.push(`${plural(g.ids.length, 'parcel', 'parcels')} of ${providerLabel(g.provider, providerNames)}${g.warehouse ? ` from ${g.warehouse}` : ''} were not asked: one ask takes at most ${MAX_PER_CALL}. Tick them in parts instead.`);
      }
      const send = groups.filter((g) => g.ids.length <= MAX_PER_CALL);
      const count = send.reduce((n, g) => n + g.ids.length, 0);
      if (count === 0) {
        setSummary({ asked: 0, already: 0, failed: [], skipped: skipped.length ? skipped : ['No parcel here is waiting for a courier pickup.'], days: [], hints: [] });
        return;
      }
      const notAsked = rows.length - count;
      const ok = window.confirm(
        `Ask the courier to collect ${plural(count, 'parcel', 'parcels')}?` +
        (notAsked ? `\n\n${plural(notAsked, 'parcel is', 'parcels are')} left out (the summary says why).` : ''),
      );
      if (!ok) {
        setSummary(null);
        return;
      }
      const result: Summary = { asked: 0, already: 0, failed: [], skipped, days: [], hints: [] };
      for (let i = 0; i < send.length; i += 1) {
        const g = send[i];
        setProgress(`Asking ${providerLabel(g.provider, providerNames)}${g.warehouse ? ` at ${g.warehouse}` : ''} for ${plural(g.ids.length, 'parcel', 'parcels')} (${i + 1} of ${send.length})`);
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
            if (s?.alreadyScheduled) result.already += 1;
            else result.asked += 1;
            const day = s?.scheduledFor ? String(s.scheduledFor) : '';
            if (day && !result.days.includes(day)) result.days.push(day);
          }
          for (const f of failed) result.failed.push({ name: String(f?.shipmentNumber || f?.shipmentId || ''), message: String(f?.message || 'Pickup failed') });
          if (data?.hint) result.hints.push(String(data.hint));
        } catch (e) {
          const message = errorText(e, 'The pickup could not be asked.');
          for (const name of g.names) result.failed.push({ name, message });
        }
      }
      setSummary(result);
      onDone();
    } catch (e) {
      setError(errorText(e, 'The parcels could not be read.'));
    } finally {
      setRunning(false);
      setProgress('');
    }
  };

  // Refusals grouped by the courier's words, so 98 parcels refused for one reason read as one line.
  const refusals = summary
    ? summary.failed.reduce<Array<{ message: string; names: string[] }>>((acc, f) => {
        const hit = acc.find((a) => a.message === f.message);
        if (hit) hit.names.push(f.name);
        else acc.push({ message: f.message, names: [f.name] });
        return acc;
      }, [])
    : [];

  // Stays mounted after a run empties the tab, so its summary is still read; with nothing waiting and nothing to say, nothing shows.
  if (total === 0 && !running && !summary && !error) return null;

  return (
    <>
      <Card className="mb-4 border-amber-200 bg-amber-50/50 shadow-sm">
        <CardContent className="p-4 space-y-2">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <p className="text-sm text-amber-900">
              {running
                ? progress || 'Working...'
                : `${plural(total, 'parcel is', 'parcels are')} waiting for a courier pickup on this tab, on every page.`}
            </p>
            <Button size="sm" className="gap-1.5" onClick={start} disabled={running || total === 0}>
              <Truck className="h-3.5 w-3.5" />
              {running ? 'Asking...' : `Ask pickup for all ${total.toLocaleString('en-IN')} waiting`}
            </Button>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          {summary && (
            <div className="rounded-md border bg-white p-3 text-sm space-y-1">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">
                  Pickup asked for {plural(summary.asked, 'parcel', 'parcels')}
                  {summary.already ? `, ${plural(summary.already, 'was', 'were')} already scheduled` : ''}
                  {summary.failed.length ? `, ${plural(summary.failed.length, 'was', 'were')} refused` : ''}.
                </p>
                <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setSummary(null)}>Close</button>
              </div>
              {summary.days.length > 0 && (
                <p>Pickup day the courier was asked for: {summary.days.join(', ')}</p>
              )}
              {refusals.map((r) => (
                <div key={r.message} className="text-red-700">
                  <p>{plural(r.names.length, 'parcel', 'parcels')} refused: {r.message}</p>
                  <p className="text-xs">{r.names.join(', ')}</p>
                </div>
              ))}
              {summary.hints.map((h) => <p key={h} className="text-amber-800">{h}</p>)}
              {summary.skipped.map((s) => <p key={s} className="text-muted-foreground">{s}</p>)}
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
        isSubmitting={running}
      />
    </>
  );
};

export default PickupAllButton;
