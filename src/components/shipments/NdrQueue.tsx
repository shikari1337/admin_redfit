import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Loader2, PhoneCall, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { errorText } from '../../services/api';
import { v2call } from '@/lib/v2/http';
import { formatDateTimeOrBlank as fmtTime } from '../../utils/date';
import {
  type NdrQueue as Queue, type NdrQueueItem, answeredWords, autoStateWords, ndrQueueOf, sinceWords,
} from '@/lib/ndrQueue';
import { fakeReportAllowed, isOpenComplaint } from '@/lib/fakeAttempt';
import { NdrActionButtons } from './NdrActions';
import { ComplaintChip, FakeAttemptDialog, ReportFakeButton, type FakeTarget } from './FakeAttempt';
import { NDR_PENDING_WORDS, ndrPendingOf, type NdrAction, kindWords } from './shipmentFacts';
import { BuyerPhone, ParcelFollowUp, parcelPhoneOf } from './ParcelFollowUp';

/**
 * The failed deliveries waiting for an answer (lane NDR-ACT-1, owner 4 Dec 2026: "why rto are coming even just after 1
 * delivery attempt"), on the board's Failed Delivery tab above its table (the table stays): the newest failed try
 * first, the courier's words, how long ago, what kind of failure it was, a courier that did not try at all, who
 * answered, and what the automatic re-attempt will do. Read from `GET /api/v2/ship/ndr/queue` only while the tab is
 * open. The answer buttons are the board's own (NdrActionButtons, NdrActionDialog) on the board's row of the parcel;
 * a parcel not on the board's page opens its drawer. FAKE-ATTEMPT-1: each row reports its latest try as a fake attempt
 * (marked "Likely fake" when the server suggests it) and shows the complaint's state once reported.
 */
interface Props {
  /** The board's rows on this tab: a parcel found here gets its answer buttons. */
  rows: any[];
  canManage: boolean;
  /** An answer picked for a board row (the board's NdrActionDialog sends it). */
  onAnswer: (shipment: any, action: NdrAction) => void;
  /** Opens the parcel's drawer. */
  onOpen: (shipmentId: string) => void;
  /** Changes whenever the board was read again (after an answer), so the queue is read again too. */
  refreshKey?: number;
  /** How many wait for an answer, once read (the Act now tile says it). */
  onWaiting?: (waiting: number) => void;
  /** One carrier's failed deliveries only (the board's carrier filter, or the Growcord Ship board). */
  provider?: string;
  /** Called after a fake attempt was reported here (the board reads again, and with it this queue); else the queue reads again itself. */
  onComplaint?: () => void;
  /**
   * The Growcord Ship board passes it (GT-1086, TICKET-DESK-24 A4): a row whose parcel is on the board's page then shows
   * the buyer's phone, the "Followed up" mark and the notes from that board row; called after one was saved.
   */
  onFollowUpChanged?: (shipmentId: string) => Promise<void> | void;
}

const PAGE = 50;

const NdrQueue: React.FC<Props> = ({ rows, canManage, onAnswer, onOpen, refreshKey, onWaiting, provider, onComplaint, onFollowUpChanged }) => {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [fakeTarget, setFakeTarget] = useState<FakeTarget | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await v2call<any>('GET', '/api/v2/ship/ndr/queue', { params: { show: showAll ? 'all' : 'waiting', limit, offset: 0, ...(provider ? { provider } : {}) } });
      if (mine !== seq.current) return;
      const q = ndrQueueOf(d);
      setQueue(q); setError(null);
      onWaiting?.(q.waiting);
    } catch (e) {
      if (mine !== seq.current) return;
      setError(errorText(e, 'The failed deliveries could not be read.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [showAll, limit, onWaiting, provider]);

  useEffect(() => { read(); }, [read, refreshKey]);

  const rowOf = (id: string) => rows.find((r) => String(r?._id ?? r?.id ?? '') === id) ?? null;

  return (
    <div className="mb-4 rounded-lg border border-red-200 bg-white">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-red-100 bg-red-50 px-4 py-2.5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-red-800">
          <PhoneCall className="h-4 w-4" aria-hidden />
          {queue ? `${queue.waiting} waiting for an answer` : 'Waiting for an answer'}
        </h3>
        {queue && (
          <span className="text-xs text-red-900/80">
            {queue.autoReattempt
              ? `Automatic re-attempt is on: the courier is asked to try again ${queue.autoAfterHours} hours after a failed try nobody answered.`
              : 'Automatic re-attempt is off: every failed delivery waits for someone here.'}
            {' '}
            <Link to="/settings/shipping" className="underline underline-offset-2">Change in Shipping settings</Link>
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showAll} onChange={(e) => { setShowAll(e.target.checked); setLimit(PAGE); }} />
            Include answered requests
          </label>
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => read()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Refresh queue
          </Button>
        </div>
      </div>

      {error && <p className="px-4 py-3 text-sm text-red-700" role="alert">{error}</p>}
      {!error && loading && !queue && (
        <p className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the failed deliveries...</p>
      )}
      {!error && queue && queue.items.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {showAll ? 'No open failed delivery.' : 'Every failed delivery has an answer.'}
        </p>
      )}

      {queue && queue.items.length > 0 && (
        <ul className="divide-y">
          {queue.items.map((i) => (
            <QueueRow key={i.id} item={i} row={rowOf(i.id)} canManage={canManage} onAnswer={onAnswer} onOpen={onOpen} onReport={setFakeTarget}
              onFollowUpChanged={onFollowUpChanged} />
          ))}
        </ul>
      )}

      {queue && queue.total > queue.items.length && (
        <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
          <span>Showing {queue.items.length} of {queue.total}</span>
          {limit < 200 && (
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setLimit((l) => Math.min(200, l + PAGE))}>
              Show more
            </Button>
          )}
        </div>
      )}

      <FakeAttemptDialog
        target={fakeTarget}
        onClose={() => setFakeTarget(null)}
        onDone={() => { if (onComplaint) onComplaint(); else read(); }}
      />
    </div>
  );
};

/** The row's latest try, as the report dialog shows it: the queue's `attempt` (the try's number), never the count. */
const fakeTargetOf = (i: NdrQueueItem): FakeTarget | null => (i.attempt && i.attempt > 0 ? {
  shipmentId: i.id,
  label: i.shipmentNumber,
  awb: i.awb,
  attempt: i.attempt,
  tryAt: i.failedAt,
  reason: i.reason,
  kind: i.kind,
  courierNoTry: i.kind === 'not_attempted',
  viaGrowcordShip: i.provider === 'growcord_ship',
  buyerAnswer: i.answer && /^customer/.test(i.answeredBy ?? '') ? i.answer.replace(/_/g, ' ') : null,
} : null);

const QueueRow: React.FC<{
  item: NdrQueueItem; row: any | null; canManage: boolean; onAnswer: Props['onAnswer']; onOpen: Props['onOpen']; onReport: (t: FakeTarget) => void;
  onFollowUpChanged?: Props['onFollowUpChanged'];
}> = ({ item: i, row, canManage, onAnswer, onOpen, onReport, onFollowUpChanged }) => {
  const order = i.orders[0];
  const openComplaint = !!i.complaint && isOpenComplaint(i.complaint.status);
  const fake = fakeTargetOf(i);
  const canReport = canManage && !!fake && i.provider !== 'manual' && fakeReportAllowed(i.status) && !openComplaint;
  const likelyFake = i.fakeSuggested && !openComplaint;
  const answered = answeredWords(i);
  // A re-attempt the courier has yet to confirm, read from the board's row of the parcel.
  const pending = !!row && ndrPendingOf(row);
  const auto = pending ? null : autoStateWords(i, fmtTime);
  const old = (i.hoursSince ?? 0) >= 24 && !i.answered;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-0.5 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <button type="button" className="font-medium text-blue-700 hover:underline" onClick={() => onOpen(i.id)}>
            {i.shipmentNumber || i.awb || 'Shipment'}
          </button>
          {order?.orderId && <span className="text-muted-foreground">Order {order.orderId}</span>}
          {order?.customerName && <span className="text-muted-foreground">{order.customerName}</span>}
          {onFollowUpChanged && row && <BuyerPhone phone={parcelPhoneOf(row)} />}
          {i.courier && <span className="text-muted-foreground">{i.courier}</span>}
          {i.awb && i.shipmentNumber && <span className="text-xs tabular-nums text-muted-foreground">AWB {i.awb}</span>}
        </div>
        <p>
          <span className={old ? 'font-semibold text-red-700' : 'font-medium'}>{sinceWords(i.hoursSince)}</span>
          {i.attempts ? <span className="text-muted-foreground">, attempt {i.attempts}</span> : null}
          {i.failedAt && fmtTime(i.failedAt) && <span className="text-muted-foreground">, {fmtTime(i.failedAt)}</span>}
        </p>
        <p><span className="text-muted-foreground">Courier says: </span>{i.reason || 'No reason given'}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span><span className="text-muted-foreground">Kind: </span>{kindWords(i.kind)}</span>
          {likelyFake && (
            <Badge variant="warn" title="The courier marked it not attempted, or the buyer said nobody came: report it if the courier did not really try">Check this attempt</Badge>
          )}
        </p>
        {i.courierNoTry > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            Courier did not try{i.courierNoTry > 1 ? ` (${i.courierNoTry} times)` : ''}: raise it with the courier
          </p>
        )}
        {answered && (
          <p className={`text-xs ${pending ? 'text-amber-800' : 'text-green-800'}`}>
            {answered}{i.answer ? `: ${i.answer.replace(/_/g, ' ')}` : ''}{i.answeredAt && fmtTime(i.answeredAt) ? `, ${fmtTime(i.answeredAt)}` : ''}
          </p>
        )}
        {pending && <p className="text-xs text-amber-800">{NDR_PENDING_WORDS}</p>}
        {auto && <p className="text-xs text-muted-foreground">{auto}</p>}
        {onFollowUpChanged && row && <ParcelFollowUp shipment={row} onChanged={onFollowUpChanged} waiting failedAt={i.failedAt} className="pt-1" />}
        {i.complaint && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Courier ticket </span>
            <button type="button" className="font-medium text-blue-700 hover:underline" onClick={() => onOpen(i.id)}>View updates</button>
            <ComplaintChip complaint={{ ...i.complaint, via: i.complaint.via ?? (i.provider === 'growcord_ship' ? 'growcord_ship' : 'own') }} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
        {canManage && row && !i.answered ? (
          <NdrActionButtons shipment={row} onPick={(a) => onAnswer(row, a)} className="sm:justify-end" />
        ) : (
          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpen(i.id)}>
            {canManage && !i.answered ? 'Answer' : 'Open'}
          </Button>
        )}
        {canReport && fake && <ReportFakeButton suggested={i.fakeSuggested} onClick={() => onReport(fake)} />}
      </div>
    </li>
  );
};

export default NdrQueue;
