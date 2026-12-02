import React from 'react';
import { getStatusColorClass, getStatusLabel } from './StatusBadge';
import { formatPicked, pickDate, HISTORY_DATE_KEYS } from '../../utils/date';
import { returnEventLabel } from '../returns/returnWords';

interface StatusHistoryEntry {
  status: string;
  /** Entries have drifted between changed_at / timestamp — read whichever exists. */
  changedAt?: string | Date;
  changed_at?: string | Date;
  timestamp?: string | Date;
  changedBy?: {
    name?: string;
    email?: string;
  } | string;
  /** The raw field the backend actually writes (`status_history` is JSONB and
   *  deliberately never camelCased by the API layer's response normalizer —
   *  see OPAQUE_VALUE_KEYS in services/api.ts — so this is what's really here). */
  changed_by?: string;
  notes?: string;
  location?: string;
  /** A return event (RET-PICKUP-2 §3: `return_approved`, `return_pickup_booked` ...). `status` is then the order's
   *  status after it, often unchanged, so the entry is labelled by the event, and `notes` say which return. */
  event?: string | null;
}

/** One entry of the order's event log (`orders.timeline`): invoice numbers set, invoices uploaded,
 *  the floor's invoice flag raised and cleared, shipments. */
interface TimelineEvent {
  event?: string | null;
  timestamp?: string | Date;
  description?: string | null;
  status?: string | null;
  location?: string | null;
}

interface OrderStatusHistoryProps {
  statusHistory?: StatusHistoryEntry[];
  /** The order's event log (ORDER-FLAG-1), shown in the same list. */
  timeline?: TimelineEvent[];
  /** Staff ids the order already names (assigned, created, credited) to their names, so an
   *  entry written with a bare staff id reads as a person. */
  staffNames?: Record<string, string>;
}

/** One row of the merged list. */
interface Row {
  at: number;
  /** The pill: a status, a return event, or an event-log entry's own words. */
  pill: { text: string; className: string };
  when: Record<string, any>;
  by?: string;
  location?: string;
  notes?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An event-log entry that only repeats a status change already in the history (same status
 *  within a minute: "Order Shipped" beside the `shipped` entry) is shown once. */
const DUPLICATE_WINDOW_MS = 60_000;

/** The neutral pill an event-log entry wears; a flag's entries wear red. */
const eventPillClass = (event: string) => (/flag/i.test(event)
  ? 'bg-red-100 text-red-700'
  : 'bg-slate-100 text-slate-600');

/**
 * Order timeline — ONE compact line per change.
 *
 * Each entry used to be a bordered block with the status, the date, and then
 * "Location: …" / "Changed by: …" / notes each on their own line — four rows of
 * chrome for one fact, so a normal order's history filled most of a screen. It
 * is now a single dense row: status pill · date **and time** · who · note, with
 * a hairline rail connecting them. Nothing was dropped, it just stopped
 * spending a paragraph per event.
 *
 * ORDER-FLAG-1 (owner 2 Dec 2026: "order detail page logs timeline"): the order's
 * event log (`timeline`: an invoice number typed, an invoice uploaded, the floor's
 * invoice flag raised, kept or cleared) is listed with the status changes, newest
 * first, instead of never appearing on the page. A payment taken online after a
 * COD order was placed is a status entry of its own ("Paid online ...").
 */
const OrderStatusHistory: React.FC<OrderStatusHistoryProps> = ({ statusHistory, timeline, staffNames }) => {
  const nameOf = (raw?: string): string | undefined => {
    if (!raw) return undefined;
    const known = staffNames?.[raw];
    if (known) return known;
    return UUID.test(raw) ? `staff ${raw.slice(0, 8)}` : raw;
  };

  const history = statusHistory ?? [];
  const rows: Row[] = history.map((entry) => {
    const changedBy = (typeof entry.changedBy === 'string'
      ? entry.changedBy
      : entry.changedBy?.name || entry.changedBy?.email) || entry.changed_by;
    const returnEvent = typeof entry.event === 'string' && entry.event ? entry.event : null;
    return {
      at: pickDate(entry, ...HISTORY_DATE_KEYS)?.getTime() ?? 0,
      pill: {
        text: returnEvent ? returnEventLabel(returnEvent) : getStatusLabel('order', entry.status),
        className: getStatusColorClass('order', returnEvent ? 'returned' : entry.status),
      },
      when: entry,
      by: nameOf(changedBy),
      location: entry.location,
      notes: entry.notes,
    };
  });

  const statusTimes = history.map((h) => ({
    status: h.status,
    at: pickDate(h, ...HISTORY_DATE_KEYS)?.getTime() ?? 0,
  }));
  for (const ev of Array.isArray(timeline) ? timeline : []) {
    if (!ev || typeof ev !== 'object') continue;
    const at = pickDate(ev, ...HISTORY_DATE_KEYS)?.getTime() ?? 0;
    const repeats = ev.status
      && statusTimes.some((s) => s.status === ev.status && Math.abs(s.at - at) <= DUPLICATE_WINDOW_MS);
    if (repeats) continue;
    const text = (ev.event && String(ev.event)) || (ev.status ? getStatusLabel('order', ev.status) : 'Update');
    rows.push({
      at,
      pill: { text, className: eventPillClass(text) },
      when: ev,
      location: ev.location ?? undefined,
      notes: ev.description ?? undefined,
    });
  }

  const entries = rows.sort((a, b) => b.at - a.at); // newest first

  return (
    <div className="p-4">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-700">Timeline</h2>
        {entries.length > 0 && (
          <span className="text-xs font-bold tabular-nums text-slate-400">{entries.length} entr{entries.length === 1 ? 'y' : 'ies'}</span>
        )}
      </div>

      {entries.length === 0 ? (
        <p className="py-3 text-center text-sm font-semibold text-slate-400">
          No status changes yet.
        </p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {entries.map((entry, index) => (
            <li key={index} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-1.5">
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${entry.pill.className}`}>
                {entry.pill.text}
              </span>
              {/* Date AND time — an ops timeline is useless without the clock. */}
              <span className="whitespace-nowrap text-xs font-bold tabular-nums text-slate-600">
                {formatPicked(entry.when, HISTORY_DATE_KEYS, 'dd MMM yyyy, hh:mm a')}
              </span>
              {entry.by && (
                <span className="text-xs font-semibold text-slate-500">by {entry.by}</span>
              )}
              {entry.location && (
                <span className="text-xs font-medium text-slate-400">at {entry.location}</span>
              )}
              {entry.notes && (
                <span className="w-full text-xs font-medium text-slate-500">{entry.notes}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

export default OrderStatusHistory;
