/**
 * Growcord Ship's pickup visits (GS-FEAT-1 F2, owner 28 Nov 2026: "cancel or move a pickup"): every visit asked on
 * Growcord Ship between two days (GET /api/v2/ship/pickups), with its day, slot, parcels and what the courier said.
 * A visit still to come can be moved to another day or slot (a cancel and a new request in one step) or cancelled with
 * a reason; the page says whether the courier was told or must be called. A parcel booked from the store's own orders
 * is also moved or cancelled from its shipment row (the shipments board and the shipment drawer).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Loader2, RefreshCw } from 'lucide-react';
import { errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDate } from '../../utils/date';
import { growshipAPI, gsStatusText, isNotEnabled, type GsPickup } from '@/lib/v2/growship';
import { pickupCancelText } from '../../components/shipments/shipmentFacts';
import PickupModal from '../../components/shipments/PickupModal';
import { PeriodSortBar, usePeriodFilter } from '../../hooks/usePeriodFilter';
import {
  Page, PageHeader, SectionCard, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, Btn, FilterBar,
} from '../../components/erp';

/** The visit statuses still to come (ship domain/ship_ops.rs: a request is `requested`, `confirmed` once accepted). */
const TO_COME = ['requested', 'confirmed'];

const words = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return ''; }
};

const GrowshipPickups: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('shipments.manage');
  // GS-DATES-1 (owner 6 Dec 2026): one period and a sort by pickup day, kept in the address. This month runs to its last
  // day here (visits are asked ahead), and the earliest day comes first, as this page always listed them.
  const period = usePeriodFilter({ wholeMonth: true, defaultSort: 'oldest' });
  const [rows, setRows] = useState<GsPickup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The move window (the same pickup window the shipments board uses).
  const [moving, setMoving] = useState<GsPickup | null>(null);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState('');
  const [notes, setNotes] = useState('');

  const load = () => {
    setRows(null); setError(null);
    // All time has no day either side: the door then answers every visit.
    growshipAPI.pickups({ ...(period.from ? { from: period.from } : {}), ...(period.to ? { to: period.to } : {}) })
      .then((r) => setRows(r))
      .catch((e) => { setRows([]); setError(isNotEnabled(e) ? 'Growcord Ship is not switched on for this store yet.' : errorText(e, 'The pickups could not be read.')); });
  };
  useEffect(load, [period.from, period.to]); // eslint-disable-line react-hooks/exhaustive-deps
  // By pickup day, the earliest first unless Newest first is picked (a sort of what was read, no new read).
  const shown = useMemo(() => {
    if (!rows) return null;
    const byDay = (a: GsPickup, b: GsPickup) => String(a.pickup_date ?? '').localeCompare(String(b.pickup_date ?? ''));
    return [...rows].sort(period.sort === 'oldest' ? byDay : (a, b) => byDay(b, a));
  }, [rows, period.sort]);

  const cancel = async (p: GsPickup) => {
    const reason = window.prompt(`Cancel the pickup of ${formatDate(p.pickup_date, 'dd MMM yyyy', p.pickup_date ?? '')}. Why? (kept with the visit)`);
    if (reason === null) return;
    if (reason.trim().length < 3) { setNote(null); setError('Say why the pickup is cancelled, in a few words.'); return; }
    setBusy(p.id); setError(null); setNote(null);
    try {
      const r = await growshipAPI.cancelPickup(p.id, reason.trim());
      setNote(`${pickupCancelText(r)}${Number(r?.unlinked) > 0 ? ` ${r.unlinked} parcel${Number(r.unlinked) === 1 ? '' : 's'} left the visit.` : ''}`);
      load();
    } catch (e) {
      setError(`Not cancelled: ${errorText(e, 'the pickup could not be cancelled.')}`);
    } finally {
      setBusy(null);
    }
  };

  const move = async () => {
    if (!moving || !date) return;
    setBusy(moving.id); setError(null); setNote(null);
    try {
      const r = await growshipAPI.movePickup(moving.id, { pickup_date: date, ...(slot ? { slot } : {}), ...(notes ? { notes } : {}) });
      const when = r?.scheduled?.pickup?.pickup_date ?? date;
      setNote(`${r?.cancelled ? `${pickupCancelText(r.cancelled)} ` : ''}Pickup moved to ${formatDate(when, 'dd MMM yyyy', when)}.`);
      setMoving(null); setDate(''); setSlot(''); setNotes('');
      load();
    } catch (e) {
      setError(`Not moved: ${errorText(e, 'the pickup could not be moved.')}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page>
      <PageHeader
        icon={CalendarClock}
        title="Pickups"
        description="Every courier visit asked on Growcord Ship. Move a visit to another day, or cancel it; the page says when the courier must be called."
        actions={<Btn variant="outline" onClick={load} disabled={rows === null}><RefreshCw /> Read again</Btn>}
      />
      <FilterBar>
        <PeriodSortBar
          filter={period}
          label="Pickup day"
          maxDay=""
          tip="The visits whose pickup day falls in this period. This month runs to its last day here, as visits are asked ahead; a custom range may run to any later day. Oldest first puts the earliest pickup day first, as this page always listed them."
        />
      </FilterBar>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {note && <p className="text-sm text-emerald-700">{note}</p>}
      <SectionCard flush title="Visits" description={rows ? `${rows.length} visit${rows.length === 1 ? '' : 's'} between these days.` : 'Reading the pickups...'}>
        <TableShell>
          <table className="w-full min-w-[48rem] text-sm">
            <THead>
              <Th>Day</Th><Th>Slot</Th><Th>Status</Th><Th num>Parcels</Th><Th>Courier's words</Th><Th> </Th>
            </THead>
            <TBody>
              {rows !== null && rows.length === 0 && <EmptyRow colSpan={6}>No pickup visit between these days.</EmptyRow>}
              {(shown ?? []).map((p) => {
                const toCome = TO_COME.includes(String(p.status ?? ''));
                return (
                  <Tr key={p.id}>
                    <Td className="whitespace-nowrap font-medium">{formatDate(p.pickup_date, 'dd MMM yyyy', p.pickup_date ?? '')}</Td>
                    <Td>{p.slot || <span className="text-ink-mute">Any time</span>}</Td>
                    <Td>
                      {gsStatusText(p.status)}
                      {Number(p.missed_count) > 0 && <span className="block text-xs text-amber-700">Missed {p.missed_count} time{Number(p.missed_count) === 1 ? '' : 's'}</span>}
                      {p.courier_pickup_token && <span className="block font-mono text-xs text-ink-mute">{p.courier_pickup_token}</span>}
                    </Td>
                    <Td num>{p.picked_pieces != null && Number(p.picked_pieces) > 0 ? `${p.picked_pieces} of ${p.expected_pieces ?? 0}` : (p.expected_pieces ?? 0)}</Td>
                    <Td muted className="max-w-[18rem] break-words">{words(p.connector_answer)}{p.notes ? <span className="block">{p.notes}</span> : null}</Td>
                    <Td className="whitespace-nowrap text-right">
                      {canManage && toCome && (
                        <span className="inline-flex gap-2">
                          <Btn size="sm" variant="outline" disabled={busy !== null} onClick={() => { setMoving(p); setDate(''); setSlot(p.slot ?? ''); setNotes(''); }}>Move</Btn>
                          <Btn size="sm" variant="dangerOutline" disabled={busy !== null} onClick={() => void cancel(p)}>
                            {busy === p.id ? <Loader2 className="animate-spin" /> : null} Cancel
                          </Btn>
                        </span>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      </SectionCard>
      <PickupModal
        isOpen={!!moving}
        isMove
        onClose={() => { setMoving(null); setDate(''); setSlot(''); setNotes(''); }}
        onSubmit={() => void move()}
        pickupDate={date}
        pickupTimeSlot={slot}
        pickupNotes={notes}
        onDateChange={setDate}
        onTimeSlotChange={setSlot}
        onNotesChange={setNotes}
        isSubmitting={!!moving && busy === moving.id}
      />
    </Page>
  );
};

export default GrowshipPickups;
