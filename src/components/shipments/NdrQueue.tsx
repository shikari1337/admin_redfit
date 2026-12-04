import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Loader2, PhoneCall, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { errorText } from '../../services/api';
import { v2call } from '@/lib/v2/http';
import { formatDateTime } from '../../utils/date';
import {
  type NdrQueue as Queue, type NdrQueueItem, answeredWords, autoStateWords, ndrQueueOf, sinceWords,
} from '@/lib/ndrQueue';
import { NdrActionButtons } from './NdrActions';
import { type NdrAction, kindWords } from './shipmentFacts';

/**
 * The failed deliveries waiting for an answer (lane NDR-ACT-1, owner 4 Dec 2026: "why rto are coming even just after 1
 * delivery attempt"), on the board's Failed Delivery tab above its table (the table stays): the newest failed try
 * first, the courier's words, how long ago, what kind of failure it was, a courier that did not try at all, who
 * answered, and what the automatic re-attempt will do. Read from `GET /api/v2/ship/ndr/queue` only while the tab is
 * open. The answer buttons are the board's own (NdrActionButtons, NdrActionDialog) on the board's row of the parcel;
 * a parcel not on the board's page opens its drawer.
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
}

const PAGE = 50;
const fmtTime = (iso: string) => formatDateTime(iso, '');

const NdrQueue: React.FC<Props> = ({ rows, canManage, onAnswer, onOpen, refreshKey, onWaiting, provider }) => {
  const [queue, setQueue] = useState<Queue | null>(null);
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
        <div className="ml-auto flex items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showAll} onChange={(e) => { setShowAll(e.target.checked); setLimit(PAGE); }} />
            Show answered ones too
          </label>
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => read()} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Read again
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
            <QueueRow key={i.id} item={i} row={rowOf(i.id)} canManage={canManage} onAnswer={onAnswer} onOpen={onOpen} />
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
    </div>
  );
};

const QueueRow: React.FC<{ item: NdrQueueItem; row: any | null; canManage: boolean; onAnswer: Props['onAnswer']; onOpen: Props['onOpen'] }> = ({ item: i, row, canManage, onAnswer, onOpen }) => {
  const order = i.orders[0];
  const answered = answeredWords(i);
  const auto = autoStateWords(i, fmtTime);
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
          {i.courier && <span className="text-muted-foreground">{i.courier}</span>}
          {i.awb && i.shipmentNumber && <span className="text-xs tabular-nums text-muted-foreground">AWB {i.awb}</span>}
        </div>
        <p>
          <span className={old ? 'font-semibold text-red-700' : 'font-medium'}>{sinceWords(i.hoursSince)}</span>
          {i.attempts ? <span className="text-muted-foreground">, attempt {i.attempts}</span> : null}
          {i.failedAt && fmtTime(i.failedAt) && <span className="text-muted-foreground">, {fmtTime(i.failedAt)}</span>}
        </p>
        <p><span className="text-muted-foreground">Courier says: </span>{i.reason || 'No reason given'}</p>
        <p className="text-xs"><span className="text-muted-foreground">Kind: </span>{kindWords(i.kind)}</p>
        {i.courierNoTry > 0 && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            Courier did not try{i.courierNoTry > 1 ? ` (${i.courierNoTry} times)` : ''}: raise it with the courier
          </p>
        )}
        {answered && (
          <p className="text-xs text-green-800">
            {answered}{i.answer ? `: ${i.answer.replace(/_/g, ' ')}` : ''}{i.answeredAt && fmtTime(i.answeredAt) ? `, ${fmtTime(i.answeredAt)}` : ''}
          </p>
        )}
        {auto && <p className="text-xs text-muted-foreground">{auto}</p>}
      </div>
      <div className="shrink-0">
        {canManage && row && !i.answered ? (
          <NdrActionButtons shipment={row} onPick={(a) => onAnswer(row, a)} />
        ) : (
          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onOpen(i.id)}>
            {canManage && !i.answered ? 'Answer' : 'Open'}
          </Button>
        )}
      </div>
    </li>
  );
};

export default NdrQueue;
